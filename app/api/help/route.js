import { generateText } from 'ai';
import { allowed, denied, json } from '@/lib/auth.js';

// Tried in order. The first needs paid AI Gateway credits; the second runs on the free tier.
const MODELS = [process.env.AI_GATEWAY_MODEL || 'anthropic/claude-sonnet-5.5', 'google/gemini-2.5-flash'];
const MAX_CHARS = 8000;

const INSTRUCTIONS = `You help edit scripts for short videos spoken straight to camera.
The writer is good and has a voice: plain, direct, conversational, a little funny. Keep it.
Write for the ear: short sentences, concrete words, nothing that sounds written.
Never add facts, numbers, names or claims that are not in the script.
Return only the text asked for. No preamble, no explanation, no quotation marks around it, no markdown.`;

export async function POST(request) {
  if (!allowed(request)) return denied();
  const { text, script, note } = await request.json().catch(() => ({}));
  if (typeof text !== 'string' || !text.trim()) return json({ error: 'Highlight something first.' }, 400);
  if (text.length > MAX_CHARS || (script || '').length > MAX_CHARS * 2) return json({ error: 'That is too long to help with in one go. Select a smaller part.' }, 413);

  const task = typeof note === 'string' && note.trim().slice(0, 500);
  if (!task) return json({ error: 'Say what should change.' }, 400);

  const whole = script && script !== text ? `The whole script, for context only:\n<script>\n${script}\n</script>\n\n` : '';
  const prompt = `${whole}The part to work on:\n<part>\n${text}\n</part>\n\nThe writer's request for that part: ${task}\n\nReturn the replacement for that part only.`;
  for (const model of MODELS) {
    try {
      const { text: result } = await generateText({ model, instructions: INSTRUCTIONS, prompt, maxOutputTokens: 4000 });
      if (result.trim()) return json({ text: result.trim(), model });
      console.error('help returned nothing', model);
    } catch (error) {
      console.error('help failed', model, error?.name, error?.message);
    }
  }
  return json({ error: 'The editing help is not available right now.' }, 502);
}
