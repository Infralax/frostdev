// @ts-ignore
import systemPromptText from '../systemprompt.md?raw';
import { marked } from 'marked';
import { getActiveFiles, clearActiveFiles } from './attachments';
import { meshChat } from './meshapi';
import { reloadOpenTab } from './explorer';

export let agentChatHistory: { role: string, content: any }[] = [];

// Model output is rendered inside Frost. Never allow a generated <style> or document-level
// tag to modify the host application's theme or layout while a response is streaming.
function sanitizeAgentHtml(html: string): string {
    return html
        .replace(/<(?:style|script|link|base|iframe|object|embed)[^>]*>[\s\S]*?<\/(?:style|script|iframe|object|embed)>/gi, '')
        .replace(/<(?:style|script|link|base|iframe|object|embed)[^>]*\/?\s*>/gi, '');
}

// ── Persistent conversation history (localStorage) ────────────────────────
const HISTORY_KEY = 'frost_chat_history';

export interface HistorySession {
  id: string;
  timestamp: number;
  preview: string;           // first user message truncated
  messages: { role: string; content: string }[];
}

export function loadHistorySessions(): HistorySession[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch { return []; }
}

/** Send five recent messages and retrieve only relevant older memories. */
function buildRagContext(): { role: string; content: any }[] {
  const system = agentChatHistory.find(m => m.role === 'system');
  const conversation = agentChatHistory.filter(m => m.role === 'user' || m.role === 'assistant');
  const recent = conversation.slice(-5);
  const older = conversation.slice(0, -5);
  const latest = [...conversation].reverse().find(m => m.role === 'user');
  const query = typeof latest?.content === 'string' ? latest.content.toLowerCase() : '';
  const terms = query.match(/[a-z0-9_]{4,}/g) || [];
  const memories = older.map(m => {
    const text = typeof m.content === 'string' ? m.content : '';
    return { m, text, score: terms.reduce((n, term) => n + Number(text.toLowerCase().includes(term)), 0) };
  }).filter(item => item.score > 0 && item.text).sort((a, b) => b.score - a.score).slice(0, 2)
    .map(item => `[${item.m.role}] ${item.text.slice(0, 1200)}`);
  const result: { role: string; content: any }[] = [];
  if (system) result.push({ ...system, content: `${system.content}${memories.length ? `\n\n[RETRIEVED CONVERSATION MEMORY]\n${memories.join('\n\n')}` : ''}` });
  return [...result, ...recent];
}

export function resumeHistorySession(session: HistorySession, viewport: HTMLElement | null) {
  const ctx = getWorkspaceContext();
  const system = systemPromptText.replace(/{Date}/g, ctx.date).replace(/{Time}/g, ctx.time)
    .replace(/{ActiveWorkspace}/g, ctx.rootPath).replace(/{ProjectName}/g, ctx.projectName);
  agentChatHistory.splice(0, agentChatHistory.length, { role: 'system', content: system }, ...session.messages);
  (window as any).__frostSessionId = session.id;
  if (viewport) {
    viewport.innerHTML = '';
    session.messages.forEach(message => appendAgentChatBubble(
      message.role === 'assistant' ? 'assistant' : 'user',
      String(message.content).replace(/\[Message Sent:.*?\]\n\n/, ''), viewport
    ));
  }
}

function saveCurrentSession() {
  const userMessages = agentChatHistory.filter(m => m.role === 'user');
  if (userMessages.length === 0) return;

  const sessions = loadHistorySessions();

  // Extract only user/assistant for storage (skip system & tool_response bloat)
  const storable = agentChatHistory
    .filter(m => m.role === 'user' || m.role === 'assistant')
    .map(m => ({
      role: m.role,
      content: typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content)
          ? m.content.find((c: any) => c.type === 'text')?.text ?? ''
          : String(m.content)
    }))
    .filter(m => !m.content.startsWith('<tool_response>'));

  if (storable.length === 0) return;

  const firstUserText = storable.find(m => m.role === 'user')?.content ?? '';
  const preview = firstUserText.replace(/\[Message Sent:.*?\]\n\n/, '').slice(0, 80);

  // Upsert by session id stored on the history array (one session per page load)
  const sessionId = (window as any).__frostSessionId;
  const existingIdx = sessions.findIndex(s => s.id === sessionId);
  const session: HistorySession = { id: sessionId, timestamp: Date.now(), preview, messages: storable };

  if (existingIdx >= 0) {
    sessions[existingIdx] = session;
  } else {
    sessions.unshift(session); // newest first
  }

  // Keep max 50 sessions
  if (sessions.length > 50) sessions.splice(50);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(sessions));
}

function getWorkspaceContext() {
    const rootPath = (window as any).__frostRootPath || "";
    let projectName = "";
    if (rootPath) {
        const parts = rootPath.split(/[/\\]/);
        projectName = parts[parts.length - 1] || "";
    }
    
    const now = new Date();
    const dateStr = now.toLocaleDateString();
    const timeStr = now.toLocaleTimeString();

    return {
        rootPath: rootPath || "None",
        projectName: projectName || "None",
        date: dateStr,
        time: timeStr
    };
}

export async function executeAI(promptText: string, agentChatViewport: HTMLElement | null) {
    const getInvoke = () => (window as any).__TAURI__?.core?.invoke;
    const invoke = getInvoke();
    if (!invoke) {
        console.error("Tauri invoke not found.");
        return;
    }

    // Read and encode attachments
    const files = getActiveFiles();
    const attachments: string[] = [];
    
    const fileToBase64 = (file: File): Promise<string> => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = error => reject(error);
        });
    };

    for (const file of files) {
        try {
            const b64 = await fileToBase64(file);
            attachments.push(b64);
        } catch (e) {
            console.error("Base64 conversion failed for file:", file.name, e);
        }
    }
    clearActiveFiles();

    // Load System Prompt on first run (Bundled natively via Vite)
    if (agentChatHistory.length === 0) {
        const ctx = getWorkspaceContext();
        const formattedPrompt = systemPromptText
            .replace(/{Date}/g, ctx.date)
            .replace(/{Time}/g, ctx.time)
            .replace(/{ActiveWorkspace}/g, ctx.rootPath)
            .replace(/{ProjectName}/g, ctx.projectName);
        agentChatHistory.push({ role: "system", content: formattedPrompt });
    }

    const timeContext = `[Message Sent: ${new Date().toLocaleString()}]\n\n`;

    if (attachments.length > 0) {
        const contentArray: any[] = [{ type: "text", text: timeContext + promptText }];
        for (const url of attachments) {
            contentArray.push({
                type: "image_url",
                image_url: { url: url }
            });
        }
        agentChatHistory.push({ role: "user", content: contentArray });
    } else {
        agentChatHistory.push({ role: "user", content: timeContext + promptText });
    }

    const bubble = appendAgentChatBubble('user', promptText, agentChatViewport);
    if (attachments.length > 0) {
        const attachmentContainer = document.createElement('div');
        attachmentContainer.style.display = 'flex';
        attachmentContainer.style.gap = '8px';
        attachmentContainer.style.marginTop = '8px';
        attachmentContainer.style.flexWrap = 'wrap';
        for (const url of attachments) {
            const img = document.createElement('img');
            img.src = url;
            img.style.maxWidth = '120px';
            img.style.maxHeight = '120px';
            img.style.borderRadius = '8px';
            img.style.border = '1px solid var(--frost-border, #e2e8f0)';
            attachmentContainer.appendChild(img);
        }
        bubble.appendChild(attachmentContainer);
    }

    const apiKey = localStorage.getItem('mesh_api_key') || '';
    let loadingBubble = appendAgentChatBubble('assistant', 'Frost is thinking...', agentChatViewport);

    try {
        const model = (document.getElementById('agent-chat-model') as HTMLSelectElement)?.value?.trim() || '';
        if (!model) {
            if (loadingBubble) loadingBubble.innerHTML = `<div class="agent-response markdown-body" style="color:#f87171;">⚠️ No model selected. Click <strong>+</strong> in the chat header to add a model (e.g. <code>openai/gpt-4o</code>).</div>`;
            return;
        }

        let maxLoops = 12;
        let loops = 0;

        while (loops < maxLoops) {
            loops++;
            const startTime = Date.now();
            let answer = await meshChat(buildRagContext(), apiKey, model);
            answer = answer.replace(/\\n/g, '\n'); // Sanitize hallucinated escape sequences
            answer = answer.replace(/<channel\|?>/gi, ''); // Sanitize Llama specific hallucination
            
            // Fallback for AI forgetting <thinking> tag
            if (!answer.match(/<thinking>/i) && answer.includes("Prioritizing Tool Usage")) {
                const parts = answer.split(/<\$|<GetDirectoryContent|<ReadFile|<ReadFIle/i);
                if (parts.length > 0 && parts[0].includes("Prioritizing Tool Usage")) {
                    answer = answer.replace(parts[0], `<thinking>\n${parts[0].trim()}\n</thinking>\n`);
                }
            }

            const timeTaken = Math.max(1, Math.round((Date.now() - startTime) / 1000));
            agentChatHistory.push({ role: "assistant", content: answer });
            saveCurrentSession();

            // Extract thinking and response blocks
            const thinkMatch = answer.match(/<thinking>([\s\S]*?)(?:<\/thinking>|$)/i);
            const responseMatch = answer.match(/<\$>([\s\S]*?)<\/\$>/);
            
            let displayHTML = "";
            if (thinkMatch) {
                const parsedThinking = sanitizeAgentHtml(await marked.parse(thinkMatch[1].trim()));
                displayHTML += `<details class="agent-thinking-details" style="margin-bottom: 0px;"><summary style="cursor: pointer; opacity: 0.7; font-size: 0.9em; user-select: none;">Thought for ${timeTaken}s <span style="font-size: 0.8em; opacity: 0.5;">&gt;</span></summary><div class="agent-thinking-content markdown-body" style="margin-top: 10px; margin-left: 2px; padding-left: 12px; border-left: 3px solid currentColor; opacity: 0.7; font-size: 0.85em; background: transparent; padding-bottom: 0;">${parsedThinking}</div></details>`;
            }
            let rawResponse = "";
            if (responseMatch) {
                rawResponse = responseMatch[1].trim();
            } else {
                // Fallback: strip out the thinking block and tool tags if they exist, and treat the rest as the response
                rawResponse = answer
                    .replace(/<thinking>([\s\S]*?)(?:<\/thinking>|$)/gi, "")
                    .replace(/<GetTools>/gi, "")
                    .replace(/<GetDirectoryContent>([^<]+)<\/GetDirectoryContent>/gi, "")
                    .replace(/<ReadFile>([^<]+)<\/ReadFile>/gi, "")
                    .replace(/<ReadFIle>([^<]+)<\/ReadFIle>/gi, "")
                    .replace(/<WriteContent\s+file="([^"]+)">([\s\S]*?)<\/WriteContent>/gi, "")
                    .replace(/<WriteContent>([\s\S]*?)<\/?WriteContent(?:=)?"([^"]+)">/gi, "")
                    .replace(/<CreateFile>([^<]+)<\/CreateFile>/gi, "")
                    .replace(/<CreateFolder>([^<]+)<\/CreateFolder>/gi, "")
                    .trim();
            }

            if (rawResponse) {
                let parsedResponse = rawResponse.replace(/👋/g, '<span class="waving-emoji">👋</span>');
                // Process <tag> elements asynchronously so markdown works inside them
                const tagRegex = /<tag(?:=([^>]+))?>([\s\S]*?)<\/tag>/g;
                const matches = [...rawResponse.matchAll(tagRegex)];
                
                for (const match of matches) {
                    const fullMatch = match[0];
                    const color = match[1];
                    let content = match[2];
                    
                    let title = "NOTE";
                    let body = content.trim();
                    const colonIndex = body.indexOf(':');
                    if (colonIndex !== -1 && colonIndex < 40) {
                        title = body.substring(0, colonIndex).trim();
                        body = body.substring(colonIndex + 1).trim();
                    }
                    const safeColor = color ? color.trim() : "var(--frost-accent, #6366f1)";
                    const parsedBody = await marked.parse(body);
                    
                    const html = `<div class="agent-attention-box" style="--tag-color: ${safeColor};">
<div class="agent-attention-title">${title}</div>
<div class="agent-attention-body">${parsedBody}</div>
</div>`;
                    parsedResponse = parsedResponse.replace(fullMatch, html);
                }
                const parsedMarkdown = sanitizeAgentHtml(await marked.parse(parsedResponse));
                displayHTML += `<div class="agent-response markdown-body">${parsedMarkdown}</div>`;
            }

            if (displayHTML) {
                loadingBubble.innerHTML = displayHTML;
            } else {
                loadingBubble.textContent = "Executing...";
            }

            // ── WebSearch & WebResearch: parse both tags, run in parallel ──
            const webSearchRegex = /<(WebSearch|WebResearch)>([\s\S]*?)<\/\1>/gi;
            const webSearchQueries: string[] = [];
            let wsMatch;
            while ((wsMatch = webSearchRegex.exec(answer)) !== null) {
                const q = wsMatch[2].trim();
                if (q) webSearchQueries.push(q);
            }

            if (webSearchQueries.length > 0) {
                const searchIndicatorHtml = `
                    <div class="web-search-indicator">
                        <div class="web-search-loading-header">
                            <div style="display:flex; align-items:center; opacity:0.6; visibility:hidden;">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
                            </div>
                            <div class="web-search-icon web-search-spinner" style="color: #34d399;">
                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <line x1="12" y1="2" x2="12" y2="6"></line>
                                    <line x1="12" y1="18" x2="12" y2="22"></line>
                                    <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line>
                                    <line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line>
                                    <line x1="2" y1="12" x2="6" y2="12"></line>
                                    <line x1="18" y1="12" x2="22" y2="12"></line>
                                    <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line>
                                    <line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
                                </svg>
                            </div>
                            <div class="web-search-text" style="color: var(--frost-text-primary);">Deep Research: ${webSearchQueries.join(', ')}</div>
                        </div>
                    </div>
                `;
                const searchContainer = document.createElement('div');
                searchContainer.innerHTML = searchIndicatorHtml;
                loadingBubble.appendChild(searchContainer);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    const searchPromises = webSearchQueries.map(q =>
                        invoke('deep_research', { query: q })
                            .then((res: any) => `## Search: "${q}"\n${res}`)
                            .catch((err: any) => `## Search: "${q}"\nError: ${err.toString()}`)
                    );
                    const allResults = await Promise.all(searchPromises);
                    const combinedResults = allResults.join('\n\n');
                    agentChatHistory.push({ role: "user", content: `<tool_response>\n${combinedResults}\n</tool_response>` });

                    // Parse the raw markdown results into an elegant UI list
                    const parsedResultsHtml = combinedResults
                        .split('---')
                        .map(block => block.trim())
                        .filter(block => block.length > 0)
                        .map(block => {
                            const lines = block.split('\n');
                            const titleLine = lines[0] || '';
                            const urlLine = lines.find(l => l.startsWith('URL:')) || '';
                            
                            const titleMatch = titleLine.match(/### Result \d+ — (.*)/);
                            const title = titleMatch ? titleMatch[1] : 'Unknown Title';
                            
                            const url = urlLine.replace('URL: ', '').trim();
                            
                            const urlIndex = lines.indexOf(urlLine);
                            const snippet = lines.slice(urlIndex + 1).join('\n').trim();
                            
                            if(!url) return '';
                            
                            let hostname = '';
                            try { hostname = new URL(url).hostname; } catch(e) {}
                            
                            return `
                                <a href="${url.replace(/"/g, '&quot;')}" target="_blank" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; text-decoration: none; border-bottom: 1px solid var(--frost-border, #e2e8f0); color: inherit; transition: background 0.1s; cursor: default;" onmouseover="this.style.background='var(--frost-bg-hover, #f8fafc)'" onmouseout="this.style.background='transparent'">
                                    <div style="display: flex; align-items: center; gap: 12px; overflow: hidden; white-space: nowrap; flex: 1; padding-right: 12px;">
                                        <img src="https://www.google.com/s2/favicons?domain=${hostname}&sz=32" style="width: 16px; height: 16px; border-radius: 4px; object-fit: contain; flex-shrink: 0;" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />
                                        <div style="display: none; width: 16px; height: 16px; background: #e5e7eb; border-radius: 4px; align-items: center; justify-content: center; font-size: 10px; font-weight: bold; color: #374151; flex-shrink: 0;">${hostname ? hostname[0].toUpperCase() : 'W'}</div>
                                        <span style="font-size: 13px; color: var(--frost-text-primary); text-overflow: ellipsis; overflow: hidden;">${title.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span>
                                    </div>
                                    <span style="font-size: 12px; color: var(--frost-text-muted); flex-shrink: 0;">${hostname}</span>
                                </a>
                            `;
                        })
                        .join('');

                    if (!parsedResultsHtml) {
                        throw new Error(combinedResults);
                    }

                    // Transition GUI to Done and Expandable state
                    const doneIndicatorHtml = `
                        <details class="web-search-details">
                            <summary class="web-search-summary">
                                <div style="display:flex; align-items:center; opacity:0.6;">
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="web-search-chevron"><polyline points="9 18 15 12 9 6"></polyline></svg>
                                </div>
                                <div class="web-search-icon" style="color: #34d399;">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <circle cx="12" cy="12" r="10"></circle>
                                        <line x1="2" y1="12" x2="22" y2="12"></line>
                                        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
                                    </svg>
                                </div>
                                <div class="web-search-text" style="color: var(--frost-text-primary);">Deep Research: ${webSearchQueries.join(', ')}</div>
                                <div class="web-search-count">10 results</div>
                            </summary>
                            <div class="web-search-results" style="max-height: 260px; overflow-y: auto; border: 1px solid var(--frost-border, #e2e8f0); border-radius: 8px; margin-top: 12px; display: flex; flex-direction: column; background: var(--frost-bg-secondary, #f8fafc);">
                                ${parsedResultsHtml}
                            </div>
                        </details>
                    `;
                    searchContainer.innerHTML = doneIndicatorHtml;

                } catch (err: any) {
                    agentChatHistory.push({ role: "user", content: `<tool_response>\nWeb search failed: ${err.toString()}\n</tool_response>` });
                    const errorIndicatorHtml = `
                        <details class="web-search-details" style="border: 1px solid #ef444450; background: #ef444410;">
                            <summary class="web-search-summary">
                                <div style="display:flex; align-items:center; opacity:0.6;">
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="web-search-chevron"><polyline points="9 18 15 12 9 6"></polyline></svg>
                                </div>
                                <div class="web-search-icon" style="color: #ef4444;">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <circle cx="12" cy="12" r="10"></circle>
                                        <line x1="2" y1="12" x2="22" y2="12"></line>
                                        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1 4-10z"></path>
                                    </svg>
                                </div>
                                <div class="web-search-text" style="color: #ef4444;">Search Failed: ${webSearchQueries.join(', ')}</div>
                            </summary>
                            <div class="web-search-results">
                                <div style="padding:12px; font-size:12px; color:var(--frost-text-muted);">Error: ${err.toString()}</div>
                            </div>
                        </details>
                    `;
                    searchContainer.innerHTML = errorIndicatorHtml;
                }
                
                // Create a new bubble for the next AI text response so we don't overwrite the search UI
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            // Check for XML tool calls
            const toolMatch = answer.match(/<call:([a-zA-Z_]+)([^>]*)>(?:([\s\S]*?)<\/call:\1>)?|<call:([a-zA-Z_]+)([^>]*)\/>/);
            
            // Check for Custom Bracket tool calls
            const bracketMatchRaw = answer.match(/\{([^{}]+)\}/);
            const validBracketKeywords = [
                'GetContent-CreateFile', 'GetContent-CreateFolder',
                'GetContent-ReadFile', 'GetContent-ExecuteTerminalCommand', 'GetContent-GetFoldersContent',
                'Setting Up Workspace', "get.frost.workspace='new'", 'search.in.folder'
            ];
            
            let isBracketTool = false;
            let bracketContent = "";
            
            if (bracketMatchRaw) {
                bracketContent = bracketMatchRaw[1].trim();
                isBracketTool = validBracketKeywords.some(kw => bracketContent.includes(kw));
            }

            const getDirContentMatch = answer.match(/<GetDirectoryContent>([^<]+)<\/GetDirectoryContent>/i);
            const isGetDirContentTool = !!getDirContentMatch;

            const readFileMatch = answer.match(/<ReadFile>([^<]+)<\/ReadFile>/i) || answer.match(/<ReadFIle>([^<]+)<\/ReadFIle>/i) || answer.match(/<ReadFIle>([^<]+)<ReadFile>/i) || answer.match(/<ReadFile>([^<]+)<ReadFile>/i);
            const isReadFileTool = !!readFileMatch;

            let writeContentMatch = null;
            let fileContent = "";
            let fileName = "";
            
            const matchFormat1 = answer.match(/<WriteContent\s+file="([^"]+)">([\s\S]*?)<\/WriteContent>/i);
            const matchFormat2 = answer.match(/<WriteContent>([\s\S]*?)<\/?WriteContent(?:=)?"([^"]+)">/i);
            
            if (matchFormat1) {
                fileName = matchFormat1[1].trim();
                fileContent = matchFormat1[2];
                writeContentMatch = matchFormat1;
            } else if (matchFormat2) {
                fileContent = matchFormat2[1];
                fileName = matchFormat2[2].trim();
                writeContentMatch = matchFormat2;
            }
            const isWriteContentTool = !!writeContentMatch;

            const createFileMatch = answer.match(/<CreateFile>([^<]+)<\/CreateFile>/i);
            const isCreateFileTool = !!createFileMatch;

            const createFolderMatch = answer.match(/<CreateFolder>([^<]+)<\/CreateFolder>/i);
            const isCreateFolderTool = !!createFolderMatch;

            // Terminal command tool
            const terminalMatch = answer.match(/<terminal>([\s\S]*?)<\/terminal>/i);
            const isTerminalTool = !!terminalMatch;

            if (!toolMatch && !isBracketTool && !isGetDirContentTool && !isReadFileTool && !isWriteContentTool && !isCreateFileTool && !isCreateFolderTool && !isTerminalTool) {
                // No more tools to call, we are done
                if (!displayHTML) {
                    const parsedMarkdown = await marked.parse(answer);
                    loadingBubble.innerHTML = `<div class="agent-response markdown-body">${parsedMarkdown}</div>`;
                }
                break;
            }

            let result = "";

            if (isGetDirContentTool && getDirContentMatch) {
                const root = (window as any).__frostRootPath || "";
                let folderName = getDirContentMatch[1].trim();

                // Sanitize folderName from multi-line text and long conversational hallucination
                folderName = folderName.replace(/[`"']/g, "").trim();
                if (folderName.includes('\n')) {
                    const lines = folderName.split('\n').map(l => l.trim()).filter(l => l.length > 0);
                    if (lines.length > 0) {
                        folderName = lines[lines.length - 1];
                    }
                }
                if (folderName.includes(' ') || folderName.length > 30) {
                    const words = folderName.split(' ');
                    const lastWord = words[words.length - 1];
                    if (lastWord && lastWord.length < 30 && !lastWord.includes(' ')) {
                        folderName = lastWord;
                    } else {
                        folderName = folderName.substring(0, 27) + "...";
                    }
                }

                const indicatorHtml = `
                    <div class="workspace-search-indicator" style="display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08);">
                        <div style="color: #10b981; display: flex; align-items: center;">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                        </div>
                        <span style="font-size: 13px; color: var(--frost-text-primary); font-weight: 500;">Searching workspace for "${folderName}"...</span>
                    </div>
                `;
                const container = document.createElement('div');
                container.innerHTML = indicatorHtml;
                loadingBubble.appendChild(container);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                const rawResult = await invoke("read_workspace_dir", { root: root, folderName: folderName }) as string;

                const detailsHtml = `
                    <div class="workspace-details" style="display: flex; align-items: center; gap: 8px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08); padding: 8px 12px; font-weight: 500; font-size: 13px; color: var(--frost-text-primary);">
                        <div class="search-icon" style="color: #10b981; display: flex; align-items: center; flex-shrink: 0;">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                        </div>
                        <span style="white-space: nowrap; text-overflow: ellipsis; overflow: hidden; max-width: 90%;">
                            Searched workspace: <span style="font-family: monospace; font-weight: bold; color: var(--frost-text-primary); margin-left: 2px;">${folderName}</span>
                        </span>
                    </div>
                `;
                container.innerHTML = detailsHtml;
                result = rawResult;
                
                agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            if (isReadFileTool && readFileMatch) {
                const root = (window as any).__frostRootPath || "";
                let fileName = readFileMatch[1].trim();

                fileName = fileName.replace(/[`"']/g, "").trim();
                
                let displayFileName = fileName;
                if (displayFileName.length > 30) {
                    const parts = displayFileName.split('/');
                    const lastPart = parts[parts.length - 1];
                    if (lastPart && lastPart.length < 30) {
                        displayFileName = lastPart;
                    } else {
                        displayFileName = displayFileName.substring(0, 27) + "...";
                    }
                }

                const indicatorHtml = `
                    <div class="workspace-search-indicator" style="display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08);">
                        <div style="color: #3b82f6; display: flex; align-items: center;">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                        </div>
                        <span style="font-size: 13px; color: var(--frost-text-primary); font-weight: 500;">Reading file "${displayFileName}"...</span>
                    </div>
                `;
                const container = document.createElement('div');
                container.innerHTML = indicatorHtml;
                loadingBubble.appendChild(container);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    const rawResult = await invoke("read_file_advanced", { root: root, filePath: fileName, query: null }) as string;
                    
                    const detailsHtml = `
                        <div class="workspace-details" style="display: flex; align-items: center; gap: 8px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08); padding: 8px 12px; font-weight: 500; font-size: 13px; color: var(--frost-text-primary);">
                            <div class="search-icon" style="color: #3b82f6; display: flex; align-items: center; flex-shrink: 0;">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                            </div>
                            <span style="white-space: nowrap; text-overflow: ellipsis; overflow: hidden; max-width: 90%;">
                                Analyzed File: <span style="font-family: monospace; font-weight: bold; color: var(--frost-text-primary); margin-left: 2px;">${displayFileName}</span>
                            </span>
                        </div>
                    `;
                    container.innerHTML = detailsHtml;
                    result = rawResult;
                } catch (e) {
                    result = typeof e === 'string' ? e : "Error reading file";
                    const errHtml = `
                        <div class="workspace-details" style="display: flex; align-items: center; gap: 8px; border: 1px solid #ef444440; border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: #ef444410; padding: 8px 12px; font-weight: 500; font-size: 13px; color: #ef4444;">
                            <div class="search-icon" style="color: #ef4444; display: flex; align-items: center; flex-shrink: 0;">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                            </div>
                            <span style="white-space: nowrap; text-overflow: ellipsis; overflow: hidden; max-width: 90%;">
                                Failed to read: <span style="font-family: monospace; font-weight: bold; margin-left: 2px;">${displayFileName}</span>
                            </span>
                        </div>
                    `;
                    container.innerHTML = errHtml;
                }
                
                agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            if (isWriteContentTool && writeContentMatch) {
                const root = (window as any).__frostRootPath || "";

                let displayFileName = fileName;
                if (displayFileName.length > 30) {
                    const parts = displayFileName.split('/');
                    const lastPart = parts[parts.length - 1];
                    if (lastPart && lastPart.length < 30) {
                        displayFileName = lastPart;
                    } else {
                        displayFileName = displayFileName.substring(0, 27) + "...";
                    }
                }

                const indicatorHtml = `
                    <div class="workspace-search-indicator" style="display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08);">
                        <div style="color: #f59e0b; display: flex; align-items: center;">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                        </div>
                        <span style="font-size: 13px; color: var(--frost-text-primary); font-weight: 500;">Writing file "${displayFileName}"...</span>
                    </div>
                `;
                const container = document.createElement('div');
                container.innerHTML = indicatorHtml;
                loadingBubble.appendChild(container);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    const rawResult = await invoke("write_file_advanced", { root: root, filePath: fileName, content: fileContent }) as string;
                    
                    // Reload the tab in the editor in real-time if it happens to be open
                    const absolutePath = root + (root.endsWith("\\") || root.endsWith("/") ? "" : "/") + fileName;
                    reloadOpenTab(absolutePath, fileContent);
                    
                    const detailsHtml = `
                        <div class="workspace-details" style="display: flex; align-items: center; gap: 8px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08); padding: 8px 12px; font-weight: 500; font-size: 13px; color: var(--frost-text-primary);">
                            <div class="search-icon" style="color: #f59e0b; display: flex; align-items: center; flex-shrink: 0;">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                            </div>
                            <span style="white-space: nowrap; text-overflow: ellipsis; overflow: hidden; max-width: 90%;">
                                File Written: <span style="font-family: monospace; font-weight: bold; color: var(--frost-text-primary); margin-left: 2px;">${displayFileName}</span>
                            </span>
                        </div>
                    `;
                    container.innerHTML = detailsHtml;
                    result = rawResult;
                } catch (e) {
                    result = `File write failed: ${e}. Try using terminal commands as a fallback.`;
                    const errHtml = `
                        <div class="workspace-details" style="display: flex; align-items: center; gap: 8px; border: 1px solid #ef444440; border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: #ef444410; padding: 8px 12px; font-weight: 500; font-size: 13px; color: #ef4444;">
                            <div class="search-icon" style="color: #ef4444; display: flex; align-items: center; flex-shrink: 0;">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                            </div>
                            <span style="white-space: nowrap; text-overflow: ellipsis; overflow: hidden; max-width: 90%;">
                                Failed to write: <span style="font-family: monospace; font-weight: bold; margin-left: 2px;">${displayFileName}</span>
                            </span>
                        </div>
                    `;
                    container.innerHTML = errHtml;
                }
                
                agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            if (isCreateFileTool && createFileMatch) {
                const root = (window as any).__frostRootPath || "";
                let fileName = createFileMatch[1].trim();

                const indicatorHtml = `
                    <div class="workspace-search-indicator" style="display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08);">
                        <div style="color: #10b981; display: flex; align-items: center;">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
                        </div>
                        <span style="font-size: 13px; color: var(--frost-text-primary); font-weight: 500;">Creating file "${fileName}"...</span>
                    </div>
                `;
                const container = document.createElement('div');
                container.innerHTML = indicatorHtml;
                loadingBubble.appendChild(container);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    result = await invoke("create_file_advanced", { root: root, filePath: fileName }) as string;
                } catch (e) {
                    if (e === "FILE_ALREADY_EXISTS") {
                        result = "Failed to create file: The file already exists.";
                    } else {
                        result = "Failed to create file. Ensure the path is correct.";
                    }
                }
                
                agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            if (isCreateFolderTool && createFolderMatch) {
                const root = (window as any).__frostRootPath || "";
                let folderName = createFolderMatch[1].trim();

                const indicatorHtml = `
                    <div class="workspace-search-indicator" style="display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid var(--border-color, #ffffff14); border-radius: 8px; margin-top: 4px; margin-bottom: 4px; background: var(--badge-bg, #ffffff08);">
                        <div style="color: #10b981; display: flex; align-items: center;">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><line x1="12" y1="11" x2="12" y2="17"></line><line x1="9" y1="14" x2="15" y2="14"></line></svg>
                        </div>
                        <span style="font-size: 13px; color: var(--frost-text-primary); font-weight: 500;">Creating folder "${folderName}"...</span>
                    </div>
                `;
                const container = document.createElement('div');
                container.innerHTML = indicatorHtml;
                loadingBubble.appendChild(container);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    result = await invoke("create_folder_advanced", { root: root, folderPath: folderName }) as string;
                } catch (e) {
                    if (e === "FOLDER_ALREADY_EXISTS") {
                        result = "Failed to create folder: The folder already exists.";
                    } else {
                        result = "Failed to create folder. Ensure the path is correct.";
                    }
                }
                
                agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            // ── <terminal>command</terminal> ──────────────────────────────
            if (isTerminalTool && terminalMatch) {
                const root = (window as any).__frostRootPath || ".";
                const command = terminalMatch[1].trim();
                const displayCmd = command.length > 80 ? command.slice(0, 77) + '...' : command;

                const container = document.createElement('div');
                // Running state — collapsed pill
                container.innerHTML = `
                    <details class="frost-terminal-block">
                      <summary class="frost-terminal-summary">
                        <span class="frost-terminal-dot running"></span>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                        <span class="frost-terminal-label">TERMINAL COMMAND RUNNING…</span>
                        <code class="frost-terminal-cmd">${displayCmd.replace(/</g,'&lt;')}</code>
                      </summary>
                      <div class="frost-terminal-output">
                        <span style="opacity:0.4;font-size:11px;">Waiting for output…</span>
                      </div>
                    </details>`;
                loadingBubble.appendChild(container);
                if (agentChatViewport) agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });

                try {
                    const cmdOut: any = await invoke("run_command", { command, cwd: root });
                    const stdout = (cmdOut.stdout || '').trim();
                    const stderr = (cmdOut.stderr || '').trim();
                    const exitCode = cmdOut.exit_code ?? 0;
                    const success = exitCode === 0;

                    result = stdout || stderr
                        ? `exit_code: ${exitCode}\nstdout: ${stdout}\nstderr: ${stderr}`
                        : `exit_code: ${exitCode}\n(no output)`;

                    const outputLines = [
                        stdout ? `<span style="color:var(--frost-text-primary,#e2e8f0);">${stdout.replace(/</g,'&lt;').slice(0, 4000)}</span>` : '',
                        stderr ? `<span style="color:#f87171;">${stderr.replace(/</g,'&lt;').slice(0, 1200)}</span>` : '',
                    ].filter(Boolean).join('\n');

                    container.innerHTML = `
                        <details class="frost-terminal-block">
                          <summary class="frost-terminal-summary">
                            <span class="frost-terminal-dot ${success ? 'done' : 'error'}"></span>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${success ? '#22c55e' : '#f87171'}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                            <span class="frost-terminal-label" style="color:${success ? '#22c55e' : '#f87171'};">TERMINAL COMMAND EXECUTED</span>
                            <code class="frost-terminal-cmd">${displayCmd.replace(/</g,'&lt;')}</code>
                            <span class="frost-terminal-exit" style="color:${success ? '#22c55e' : '#f87171'};">exit ${exitCode}</span>
                          </summary>
                          <div class="frost-terminal-output">
                            <div class="frost-terminal-output-header">
                              <span style="opacity:0.5;font-size:10px;font-family:monospace;">$ ${displayCmd.replace(/</g,'&lt;')}</span>
                            </div>
                            <pre class="frost-terminal-pre">${outputLines || '<span style="opacity:0.4;">(no output)</span>'}</pre>
                          </div>
                        </details>`;
                } catch (e) {
                    result = `Terminal error: ${e}`;
                    container.innerHTML = `
                        <details class="frost-terminal-block">
                          <summary class="frost-terminal-summary">
                            <span class="frost-terminal-dot error"></span>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                            <span class="frost-terminal-label" style="color:#f87171;">TERMINAL FAILED</span>
                            <code class="frost-terminal-cmd">${displayCmd.replace(/</g,'&lt;')}</code>
                          </summary>
                          <div class="frost-terminal-output">
                            <pre class="frost-terminal-pre" style="color:#f87171;">${String(e).replace(/</g,'&lt;')}</pre>
                          </div>
                        </details>`;
                }

                agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
                loadingBubble = appendAgentChatBubble('assistant', 'Executing...', agentChatViewport);
                continue;
            }

            if (toolMatch) {
                // Parse XML tool
                let toolName = toolMatch[1] || toolMatch[4];
                let rawAttrs = toolMatch[2] || toolMatch[5] || "";
                let innerContent = toolMatch[3] || "";

                let attrs: any = {};
                const attrRegex = /([a-zA-Z_]+)="([^"]*)"/g;
                let m;
                while ((m = attrRegex.exec(rawAttrs)) !== null) {
                    attrs[m[1]] = m[2];
                }

                loadingBubble = appendAgentChatBubble('assistant', `Running tool: ${toolName}...`, agentChatViewport);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    if (toolName === "create_folder") {
                        await invoke("create_folder", { path: attrs.path });
                        result = "Folder created successfully.";
                    } else if (toolName === "write_file") {
                        await invoke("write_file_content", { path: attrs.path, content: innerContent });
                        result = "File written successfully.";
                    } else if (toolName === "read_file") {
                        result = await invoke("read_file_content", { path: attrs.path }) as string;
                    } else if (toolName === "execute_terminal") {
                        const cmdOut: any = await invoke("run_command", { command: attrs.command, cwd: attrs.cwd || "." });
                        result = `stdout: ${cmdOut.stdout}\nstderr: ${cmdOut.stderr}`;
                    } else if (toolName === "web_scrape") {
                        result = await invoke("web_scrape", { url: attrs.url }) as string;
                    } else {
                        result = `Error: Tool ${toolName} not implemented or unrecognized.`;
                    }
                } catch (err: any) {
                    result = `Tool execution failed: ${err.toString()}`;
                }
            } else if (isBracketTool) {
                // Parse Custom Bracket tool
                let content = bracketContent;
                let toolName = "Custom Command";
                loadingBubble = appendAgentChatBubble('assistant', `Running Custom Tool...`, agentChatViewport);
                if (agentChatViewport) {
                    agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
                }

                try {
                    // Utility to extract value from brackets like path=[src] or filename="[example.ts]"
                    const extract = (key: string, str: string) => {
                        const regex = new RegExp(`${key}=("?\\[[^\\]]*\\]"?|'[^']*'|"[^"]*")`);
                        const match = str.match(regex);
                        if (match) {
                            let val = match[1].replace(/^["']|["']$/g, '');
                            if (val.startsWith('[') && val.endsWith(']')) {
                                val = val.slice(1, -1);
                            }
                            return val;
                        }
                        return null;
                    };

                    if (content.includes("Frost.ai.studio:\"GetTools\"")) {
                        toolName = "GetTools";
                        const workspaceRoot = (window as any).__frostRootPath || ".";
                        // Using a predefined command to read TOOLS.md from workspace
                        const toolsPath = workspaceRoot + "/TOOLS.md";
                        try {
                           result = await invoke("read_file_content", { path: toolsPath }) as string;
                        } catch(e) {
                           result = "Error: TOOLS.md not found in the root directory.";
                        }
                    } else if (content.includes("GetContent-CreateFile")) {
                        toolName = "CreateFile";
                        let filename = extract("GetContent-CreateFile", content);
                        if (!filename) {
                            // Try alternative parsing if GetContent-CreateFile:"[name]"
                            const directMatch = content.match(/GetContent-CreateFile:\s*"\[([^\]]+)\]"/);
                            if (directMatch) filename = directMatch[1];
                        }
                        const path = extract("path", content) || ".";
                        const textMatch = content.match(/text="([^"]*)"/);
                        const text = textMatch ? textMatch[1] : "";
                        
                        const fullPath = path === "." ? filename : `${path}/${filename}`;
                        await invoke("write_file_content", { path: fullPath, content: text });
                        result = `File ${fullPath} created/written successfully.`;
                    } else if (content.includes("GetContent-CreateFolder")) {
                        toolName = "CreateFolder";
                        const folderMatch = content.match(/GetContent-CreateFolder:\s*"\[([^\]]+)\]"/);
                        const foldername = folderMatch ? folderMatch[1] : extract("GetContent-CreateFolder", content);
                        const path = extract("path", content) || ".";
                        const fullPath = path === "." ? foldername : `${path}/${foldername}`;
                        await invoke("create_folder", { path: fullPath });
                        result = `Folder ${fullPath} created successfully.`;
                    } else if (content.includes("GetContent-ReadFile")) {
                        toolName = "ReadFile";
                        const fileMatch = content.match(/GetContent-ReadFile:\s*"\[([^\]]+)\]"/);
                        const filename = fileMatch ? fileMatch[1] : extract("GetContent-ReadFile", content);
                        const path = extract("path", content) || ".";
                        const fullPath = path === "." ? filename : `${path}/${filename}`;
                        result = await invoke("read_file_content", { path: fullPath }) as string;
                    } else if (content.includes("GetContent-ExecuteTerminalCommand")) {
                        toolName = "ExecuteTerminal";
                        const cmdMatch = content.match(/GetContent-ExecuteTerminalCommand:\s*"([^"]+)"/);
                        const command = cmdMatch ? cmdMatch[1] : "";
                        const pathMatch = content.match(/path=\["([^"]+)"\]/) || content.match(/path=\[([^\]]+)\]/);
                        const path = pathMatch ? pathMatch[1] : ".";
                        const cmdOut: any = await invoke("run_command", { command: command, cwd: path });
                        result = `stdout: ${cmdOut.stdout}\nstderr: ${cmdOut.stderr}`;
                    } else if (content.includes("GetContent-GetFoldersContent")) {
                        toolName = "GetFoldersContent";
                        const path = extract("path", content) || ".";
                        const cmdOut: any = await invoke("run_command", { command: "dir /b", cwd: path });
                        result = `Folder Contents of ${path}:\n${cmdOut.stdout}`;
                    } else if (content.includes("Setting Up Workspace") || content.includes("get.frost.workspace='new'")) {
                        toolName = "SetupWorkspace";
                        const workspaceRoot = (window as any).__frostRootPath || ".";
                        const frostDir = `${workspaceRoot}/.frost`;
                        await invoke("create_folder", { path: frostDir });
                        await invoke("write_file_content", { path: `${frostDir}/state.md`, content: "# Project State\nInitialized newly." });
                        await invoke("write_file_content", { path: `${frostDir}/important_memory.md`, content: "# Important Memory\n" });
                        await invoke("write_file_content", { path: `${frostDir}/implementation_plan.md`, content: "# Implementation Plan\n" });
                        await invoke("write_file_content", { path: `${frostDir}/task.md`, content: "# Tasks\n- [ ] Initial setup" });
                        result = `Workspace .frost folder and foundational memory files created successfully and connected.`;
                    } else if (content.includes("search.in.folder")) {
                        toolName = "SearchFolder";
                        const searchMatch = content.match(/searchtext="\[([^\]]+)\]"/);
                        const searchText = searchMatch ? searchMatch[1] : "";
                        const path = extract("path", content) || ".";
                        // Windows findstr command for recursive search
                        const cmdOut: any = await invoke("run_command", { command: `findstr /s /i "${searchText}" *.*`, cwd: path });
                        result = cmdOut.stdout ? `Search Results:\n${cmdOut.stdout}` : "Not Found";
                    } else {
                        result = `Error: Unrecognized custom command syntax in bracket block.`;
                    }
                } catch(err: any) {
                    result = `Custom tool '${toolName}' execution failed: ${err.toString()}`;
                }
            }

            agentChatHistory.push({ role: "user", content: `<tool_response>\n${result}\n</tool_response>` });
        }

    } catch (error: any) {
        console.error("Mesh API call error:", error);
        loadingBubble.textContent = `Error calling API: ${error.toString()}`;
    }
}

export function appendAgentChatBubble(role: 'user' | 'assistant', text: string, agentChatViewport: HTMLElement | null): HTMLElement {
    // Hide empty state watermark on first message
    const emptyState = document.getElementById('chat-empty-state');
    if (emptyState) emptyState.style.display = 'none';

    const bubble = document.createElement('div');
    bubble.className = `agent-bubble ${role}`;
    bubble.textContent = text;
    if (agentChatViewport) {
        agentChatViewport.appendChild(bubble);
        agentChatViewport.scrollTo({ top: agentChatViewport.scrollHeight, behavior: 'smooth' });
    }
    return bubble;
}

// Expose history API to window so main.ts can access it without circular imports
(window as any).__frostHistoryAPI = { loadHistorySessions, resumeHistorySession };
