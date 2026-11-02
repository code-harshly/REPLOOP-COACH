import { apiUrl, authHeaders, isApiConfigured } from '../../lib/apiConfig';

export interface CoachAiMessage {
  role: 'user' | 'assistant';
  content: string;
  id?: string;
}

export class CoachAiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'CoachAiError';
  }
}

function consumeEvent(event: string, onText: (text: string) => void): void {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  if (!data) return;

  let payload: { text?: unknown; error?: { message?: unknown } };
  try {
    payload = JSON.parse(data) as { text?: unknown; error?: { message?: unknown } };
  } catch {
    throw new CoachAiError('The AI server sent an unreadable streaming response.');
  }
  if (typeof payload.error?.message === 'string') throw new CoachAiError(payload.error.message);
  if (typeof payload.text === 'string') onText(payload.text);
}

export function postCoachAiChatStream(
  clientId: string,
  messages: CoachAiMessage[],
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!isApiConfigured()) {
    return Promise.reject(new CoachAiError('Coach AI is not configured. Set EXPO_PUBLIC_API_URL and restart the app.'));
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let settled = false;
    let processedLength = 0;
    const settle = (error?: Error) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', handleSignalAbort);
      if (error) reject(error);
      else resolve();
    };
    const handleSignalAbort = () => request.abort();
    const consumeEvents = (flush = false) => {
      const responseText = request.responseText;
      const boundaryPattern = /\r?\n\r?\n/g;
      boundaryPattern.lastIndex = processedLength;
      let boundary = boundaryPattern.exec(responseText);
      while (boundary) {
        consumeEvent(responseText.slice(processedLength, boundary.index), onText);
        processedLength = boundary.index + boundary[0].length;
        boundaryPattern.lastIndex = processedLength;
        boundary = boundaryPattern.exec(responseText);
      }
      if (flush && processedLength < responseText.length) {
        consumeEvent(responseText.slice(processedLength), onText);
        processedLength = responseText.length;
      }
    };

    request.open('POST', apiUrl('/v1/coach-chat'), true);
    request.setRequestHeader('Accept', 'text/event-stream');
    Object.entries(authHeaders()).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.onprogress = () => {
      try {
        consumeEvents();
      } catch (error) {
        settle(error instanceof Error ? error : new Error(String(error)));
        request.abort();
      }
    };
    request.onload = () => {
      try {
        if (request.status < 200 || request.status >= 300) {
          let message = `Coach AI request failed (HTTP ${request.status}).`;
          try {
            const response = JSON.parse(request.responseText) as { error?: { message?: unknown } };
            if (typeof response.error?.message === 'string') message = response.error.message;
          } catch {
            // Keep the HTTP status when the server response is not JSON.
          }
          settle(new CoachAiError(message, request.status));
          return;
        }
        consumeEvents(true);
        settle();
      } catch (error) {
        settle(error instanceof Error ? error : new Error(String(error)));
      }
    };
    request.onerror = () => settle(new CoachAiError('Network request failed.'));
    request.ontimeout = () => settle(new CoachAiError('Coach AI request timed out.'));
    request.onabort = () => settle(new CoachAiError(
      signal?.aborted ? 'Coach AI request was cancelled.' : 'Coach AI request was aborted.'
    ));
    signal?.addEventListener('abort', handleSignalAbort);
    if (signal?.aborted) {
      handleSignalAbort();
      return;
    }
    request.send(JSON.stringify({ clientId, messages }));
  });
}
