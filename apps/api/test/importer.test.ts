import { describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { createClaudeParser, type MessagesClient } from '../src/importer';

const reply = (content: unknown[]) => ({ content }) as unknown as Anthropic.Message;
const clientOf = (...replies: Anthropic.Message[]) => {
  const create = vi.fn();
  replies.forEach((r) => create.mockResolvedValueOnce(r));
  return { create, client: { messages: { create } } as MessagesClient };
};
const note = { name: 'theo.md', text: 'Theo is a student' };

describe('claude parser', () => {
  it('asks for the tool without forcing it, and returns the cards', async () => {
    const { create, client } = clientOf(reply([{ type: 'tool_use', id: 't', name: 'record_cards', input: { cards: [{ type: 'suspect', name: 'Theo' }] } }]));
    expect(await createClaudeParser('k', 'm', client)(note)).toEqual([{ type: 'suspect', name: 'Theo' }]);
    const params = create.mock.calls[0]![0];
    expect(params.tool_choice).toEqual({ type: 'auto' });
    expect(params.model).toBe('m');
    expect(params.messages[0].content).toContain('Theo is a student');
  });

  it('retries once when the model answers in text, then succeeds', async () => {
    const { create, client } = clientOf(
      reply([{ type: 'text', text: 'Here are the cards...' }]),
      reply([{ type: 'tool_use', id: 't', name: 'record_cards', input: { cards: [] } }]),
    );
    expect(await createClaudeParser('k', 'm', client)(note)).toEqual([]);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]![0].messages.at(-1).content).toMatch(/record_cards/);
  });

  it('gives up after the retry', async () => {
    const text = reply([{ type: 'text', text: 'no' }]);
    const { create, client } = clientOf(text, text);
    await expect(createClaudeParser('k', 'm', client)(note)).rejects.toThrow(/did not return any cards/);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
