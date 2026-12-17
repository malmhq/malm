import { CliError } from '../errors.ts';

const cancelled = () =>
  new CliError({
    code: 'AI_PROVIDER_CANCELLED',
    message: 'No Claude setup token was entered, so nothing was changed.',
    hint: 'Run malm ai-providers add claude-plan again and enter the token.',
  });

/** The stdin surface the token reader needs. */
type ContainerTokenStream = NodeJS.ReadableStream & {
  setRawMode?: (mode: boolean) => void;
};

/** Bracketed paste wraps a paste in these markers; neither belongs in the token. */
const bracketedPasteMarkers = ['\u001b[200~', '\u001b[201~'];

/** Read a pasted token without echoing it; only the hidden TTY path needs raw mode. */
const readHidden = (stream: ContainerTokenStream): Promise<string> =>
  new Promise((resolve, reject) => {
    let value = '';
    // A paste marker can arrive split across chunks; hold a trailing prefix.
    let heldMarker = '';
    const cleanup = () => {
      stream.off('data', onData);
      stream.off('error', onError);
      stream.setRawMode?.(false);
      stream.pause();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const takeText = (chunk: Buffer | string) => {
      let text = heldMarker + chunk.toString();
      heldMarker = '';
      for (let length = Math.min(6, text.length); length > 0; length -= 1) {
        const suffix = text.slice(-length);
        if (
          bracketedPasteMarkers.some((marker) => marker !== suffix && marker.startsWith(suffix))
        ) {
          heldMarker = suffix;
          text = text.slice(0, -length);
          break;
        }
      }
      for (const marker of bracketedPasteMarkers) {
        text = text.replaceAll(marker, '');
      }
      return text;
    };
    // True when the character ends the read.
    const ends = (character: string) => {
      if (character === '\u0003' || (character === '\u0004' && value === '')) {
        cleanup();
        reject(cancelled());
        return true;
      }
      if (character === '\r' || character === '\n' || character === '\u0004') {
        cleanup();
        resolve(value);
        return true;
      }
      return false;
    };
    const edit = (character: string) => {
      if (character === '\u007f' || character === '\b') {
        value = value.slice(0, -1);
        return;
      }
      // A stray escape or other control character is not part of a token.
      if (character === '\u001b' || character < ' ') {
        return;
      }
      value += character;
    };
    const onData = (chunk: Buffer | string) => {
      for (const character of takeText(chunk)) {
        if (ends(character)) {
          return;
        }
        edit(character);
      }
    };
    stream.on('data', onData);
    stream.once('error', onError);
    stream.setRawMode?.(true);
    stream.resume();
  });

/** Read a pasted Claude setup token from a TTY without echoing it. */
export const readClaudeContainerToken = readHidden;
