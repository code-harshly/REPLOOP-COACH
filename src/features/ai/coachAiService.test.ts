import { setAccessToken } from '../../lib/apiConfig';
import { CoachAiError, postCoachAiChatStream } from './coachAiService';

type FakeRequest = {
  responseText: string;
  status: number;
  onprogress?: () => void;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  open: jest.Mock;
  setRequestHeader: jest.Mock;
  send: jest.Mock;
  abort: jest.Mock;
};

function fakeRequest(status: number, responseText: string): FakeRequest {
  const request: FakeRequest = {
    responseText,
    status,
    open: jest.fn(),
    setRequestHeader: jest.fn(),
    send: jest.fn(() => {
      request.onprogress?.();
      request.onload?.();
    }),
    abort: jest.fn(() => request.onabort?.()),
  };
  return request;
}

describe('postCoachAiChatStream', () => {
  const originalUrl = process.env.EXPO_PUBLIC_API_URL;
  const OriginalXMLHttpRequest = global.XMLHttpRequest;

  afterEach(() => {
    setAccessToken(null);
    if (originalUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = originalUrl;
    global.XMLHttpRequest = OriginalXMLHttpRequest;
    jest.restoreAllMocks();
  });

  it('streams a coach-scoped response through the shared server route', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test/';
    setAccessToken('coach-session-token');
    const request = fakeRequest(200, 'data: {"text":"Recent "}\n\ndata: {"text":"workouts"}\n\n');
    global.XMLHttpRequest = jest.fn(() => request) as unknown as typeof XMLHttpRequest;
    const chunks: string[] = [];

    await postCoachAiChatStream('client-id', [{ role: 'user', content: 'Summarize workouts' }], (text) => {
      chunks.push(text);
    });

    expect(request.open).toHaveBeenCalledWith('POST', 'https://api.example.test/v1/coach-chat', true);
    expect(request.setRequestHeader).toHaveBeenCalledWith('Authorization', 'Bearer coach-session-token');
    expect(JSON.parse(request.send.mock.calls[0][0])).toEqual({
      clientId: 'client-id',
      messages: [{ role: 'user', content: 'Summarize workouts' }],
    });
    expect(chunks.join('')).toBe('Recent workouts');
  });

  it('surfaces server authorization errors instead of hiding them', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    const request = fakeRequest(403, JSON.stringify({
      error: { code: 'CLIENT_AI_CONSENT_REQUIRED', message: 'Client consent is required.' },
    }));
    global.XMLHttpRequest = jest.fn(() => request) as unknown as typeof XMLHttpRequest;

    await expect(
      postCoachAiChatStream('client-id', [{ role: 'user', content: 'How is progress?' }], () => {})
    ).rejects.toEqual(expect.objectContaining<Partial<CoachAiError>>({
      message: 'Client consent is required.',
      status: 403,
    }));
  });
});
