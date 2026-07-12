import { fetch } from '@tauri-apps/plugin-http';

// ── Mesh API ──────────────────────────────────────────────────────────────────
const MESH_BASE_URL = "https://api.meshapi.ai/v1/chat/completions";

export function getMeshApiKey(): string {
  return localStorage.getItem('mesh_api_key') || '';
}

export async function meshChat(
  messages: { role: string; content: any }[],
  _apiKey: string,   // kept for signature compat — always uses getMeshApiKey()
  model: string
): Promise<string> {

  if (!model || !model.trim()) {
    throw new Error("No model selected. Add a model in the dropdown first (e.g. openai/gpt-4o).");
  }

  let finalMessages: { role: string; content: any }[] = [...messages];

  // Inject system prompt into first user message — Mesh API supports system role
  // but we keep this for maximum compatibility
  if (finalMessages.length > 0 && finalMessages[0].role === 'system') {
    const sysMsg = finalMessages.shift();
    const firstRole: string = finalMessages[0]?.role ?? '';
    if (finalMessages.length > 0 && firstRole === 'user') {
      const firstUser = { ...finalMessages[0] };
      if (typeof firstUser.content === 'string') {
        firstUser.content = `[SYSTEM INSTRUCTIONS]\n${sysMsg!.content}\n\n[USER REQUEST]\n${firstUser.content}`;
      } else if (Array.isArray(firstUser.content)) {
        firstUser.content = [
          { type: "text", text: `[SYSTEM INSTRUCTIONS]\n${sysMsg!.content}\n\n[USER REQUEST]\n` },
          ...firstUser.content
        ];
      }
      finalMessages[0] = firstUser;
    }
  }

  // Drop empty messages
  finalMessages = finalMessages.filter(m => {
    if (typeof m.content === 'string') return m.content.trim() !== "";
    if (Array.isArray(m.content)) return m.content.length > 0;
    return !!m.content;
  });

  const body = {
    model: model.trim(),
    messages: finalMessages,
    temperature: 0.7,
    max_tokens: 4096,
    stream: false,
  };

  try {
    const response = await fetch(MESH_BASE_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${getMeshApiKey()}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Mesh API Error ${response.status}: ${errText}`);
    }

    const data = await response.json();
    if (data?.choices?.[0]?.message?.content !== undefined) {
      return data.choices[0].message.content ?? "";
    }
    return `Error: unexpected response shape. Raw: ${JSON.stringify(data)}`;

  } catch (error) {
    console.error("meshChat error:", error);
    throw error;
  }
}
