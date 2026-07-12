# Claude Code Architecture & "Secret Sauce" Analysis

This document provides a comprehensive research summary of the architectural design, core mechanics, tool schema definitions, and "secret sauce" of Anthropic's **Claude Code** agentic loop, with a clear blueprint on how we can adapt its best components to build an elite, lightweight, and visual agent directly within the **Frost IDE** Tauri app.

---

## 1. The "Secret Sauce": Why Claude Code is Elite

Rather than relying on complex, bloated multi-agent chains, Claude Code excels due to a few elegant design principles:

### A. Minimalist filesystem edits (`old_string` / `new_string`)
Unlike standard LLM agents that write complex unified diffs or rewrite entire files (which consume massive tokens and frequently fail due to formatting glitches), Claude Code's `FileEdit` tool relies on simple string replacement:
*   It takes `old_string` (exact sequence of lines to replace) and `new_string` (the target replacement code).
*   This is incredibly robust because the LLM only outputs the exact code block that changes.
*   It scales perfectly to very large files since only tiny sections are modified at any time.

### B. Dual-Phase Operation (Plan Mode vs. Execution Mode)
Claude Code explicitly implements:
*   `EnterPlanMode`: The agent stops attempting direct modifications and strictly conducts research, globbing, grepping, and writing a markdown plan artifact.
*   `ExitPlanMode`: Transitioning into the actual code modification phase.
*   This prevents the model from writing bad code prematurely before it has scanned dependencies.

### C. State-Driven Token Optimization
Instead of keeping a complete chat log with verbose tool outputs in memory:
*   It dynamically truncates tool results if they are too large (like large grep outputs).
*   It uses systematic summaries of active files in context.

---

## 2. Core Tool Schema Definitions (The Engine)

Below are the primary tools utilized by Claude Code, mapped directly to their schema structures. We can replicate these tools in Frost by running them through our Rust Tauri command handlers.

```mermaid
graph TD
    User([User Request]) --> AgentLoop{Agent Loop}
    AgentLoop -->|Find Files| Glob[Glob / Grep]
    AgentLoop -->|Read Code| FileRead[File Read]
    AgentLoop -->|Propose Plan| PlanMode[Plan Mode]
    AgentLoop -->|Edit Code| FileEdit[File Edit String Replace]
    AgentLoop -->|Execute Shell| Bash[Tauri Terminal Executor]
    Glob & FileRead & PlanMode & FileEdit & Bash -->|Response| AgentLoop
```

### 1. File Editing (`FileEdit`)
Replaces a specific block of text in a file. Very similar to what we can do with Tauri backend.
```typescript
interface FileEditInput {
  file_path: string;     // Absolute path to the file
  old_string: string;    // Exact original string to find
  new_string: string;    // Replacement string
  replace_all?: boolean; // Whether to replace all matches (default: false)
}
```

### 2. Filesystem Search (`Grep` / `Glob`)
Instead of standard path traversal, it uses native `ripgrep` (`rg`) and file patterns:
```typescript
interface GrepInput {
  pattern: string;       // Regex pattern to look for in file contents
  path?: string;         // Search root directory
  glob?: string;         // Glob file filter (e.g. "*.ts")
  output_mode?: "content" | "files_with_matches" | "count";
}
```

### 3. Shell Execution (`Bash`)
Allows running standard terminal command sequences:
```typescript
interface BashInput {
  command: string;
}
```

---

## 3. Implementation Blueprint for Frost IDE (GUI Form)

Since we are stripping out CLI wrapper code, MCP resource APIs, and telemetry/login integrations, we can implement an elite GUI loop in **`src/mesh.ts`** and **`src-tauri/src/lib.rs`** as follows:

```
[Web UI Chat Input] -> [mesh.ts (Recursive XML Call Router)] 
                            |
           +----------------+----------------+
           |                                 |
  [Local JS Evaluator]             [Rust Tauri Commands]
  (History, XML parser)            - create_folder
                                   - edit_file (old/new string)
                                   - run_command (terminal)
                                   - web_search
```

### Step 1: Rust Backend Commands (`src-tauri/src/lib.rs`)
Implement the core file edit command using exact string replacement:
```rust
#[tauri::command]
fn edit_file_string(path: String, old_string: String, new_string: String) -> Result<String, String> {
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if !content.contains(&old_string) {
        return Err("Target old_string not found in file.".to_string());
    }
    let updated = content.replacen(&old_string, &new_string, 1);
    std::fs::write(&path, updated).map_err(|e| e.to_string())?;
    Ok("File updated successfully.".to_string())
}
```

### Step 2: System Prompt Instruction Set
Our `systemprompt.md` should explicitly command the AI to output tool calls in XML tags, using the `old_string` / `new_string` replacement strategy rather than outputting complex line numbers or complete file rewrites.

### Step 3: Visual Tool Tracing (UX)
In the Frost IDE, instead of printing raw logs in the terminal, every tool execution (reading files, executing bash, or editing code) should display a micro-animation with status checkmarks (e.g., `Reading src/main.ts... OK`). This gives the user real-time confidence that the agent is progressing dynamically.
