import { CliError } from '../errors.ts';

const cancelled = (command: string) =>
  new CliError({
    code: 'AI_PROVIDER_CANCELLED',
    message: 'No Claude setup token was entered, so nothing was changed.',
    hint: `Run ${command} again and enter the token.`,
  });

/** The stdin surface the token reader needs. */
type ContainerTokenStream = NodeJS.ReadableStream & {
  setRawMode?: (mode: boolean) => void;
};

const pasteStart = '\u001b[200~';
const pasteEnd = '\u001b[201~';
const bracketedPasteMarkers = [pasteStart, pasteEnd];

const invalidCharacters = () =>
  new CliError({
    code: 'AI_PROVIDER_TOKEN_INVALID',
    message: 'What was pasted has characters a Claude setup token cannot contain.',
    hint: 'Run claude setup-token again and paste the token it prints; it has no spaces.',
  });

/** Input still queued after the read ends, such as the rest of a paste, is dropped for this long. */
const drainMs = 100;

type Step = 'more' | 'submit' | 'cancel';

/** The typed or pasted text as a token: what has been read and what ends the read. */
const createTokenInput = () => {
  let value = '';
  let invalid = false;
  // Inside a bracketed paste a line break joins the lines of a wrapped token.
  let pasting = false;
  // A paste marker can arrive split across chunks; hold a trailing prefix.
  let heldMarker = '';
  const takeText = (chunk: Buffer | string) => {
    let text = heldMarker + chunk.toString();
    heldMarker = '';
    for (let length = Math.min(6, text.length); length > 0; length -= 1) {
      const suffix = text.slice(-length);
      if (bracketedPasteMarkers.some((marker) => marker !== suffix && marker.startsWith(suffix))) {
        heldMarker = suffix;
        text = text.slice(0, -length);
        break;
      }
    }
    return text;
  };
  const edit = (character: string) => {
    if (character === '\u007f' || character === '\b') {
      value = value.slice(0, -1);
    } else if (character === '\u001b' || character < ' ') {
      // A stray escape or other control character is not part of a token.
    } else if (/^[!-~]$/u.test(character)) {
      value += character;
    } else {
      // A token is printable ASCII without spaces; anything else is refused at the end.
      invalid = true;
    }
  };
  const cancels = (character: string) =>
    character === '\u0003' || (character === '\u0004' && value === '');
  // Once the read ended, any token text arriving after it refuses the token.
  let outcome: Step = 'more';
  let trailing = false;
  const step = (character: string): Step => {
    if (cancels(character)) {
      return 'cancel';
    }
    const lineBreak = character === '\r' || character === '\n';
    if (lineBreak && pasting) {
      return 'more';
    }
    if (lineBreak || character === '\u0004') {
      return 'submit';
    }
    edit(character);
    return 'more';
  };
  const feedPart = (part: string) => {
    for (const character of part) {
      if (outcome === 'more') {
        outcome = step(character);
      } else if (/^[!-~]$/u.test(character)) {
        trailing = true;
      }
    }
  };
  return {
    feed: (chunk: Buffer | string): Step => {
      for (const [index, group] of takeText(chunk).split(pasteStart).entries()) {
        pasting ||= index > 0;
        for (const [inner, part] of group.split(pasteEnd).entries()) {
          pasting &&= inner === 0;
          feedPart(part);
        }
      }
      return outcome;
    },
    token: () => {
      if (invalid || trailing) {
        throw invalidCharacters();
      }
      return value;
    },
  };
};

/** Read a pasted token without echoing it; only the hidden TTY path needs raw mode. */
const readHidden = (stream: ContainerTokenStream, command: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const input = createTokenInput();
    // Input after the submit still counts: a token cut at its first line break is refused.
    const discard = (chunk: Buffer | string) => {
      input.feed(chunk);
    };
    const stop = () => {
      stream.off('data', onData);
      stream.off('error', onError);
      stream.off('data', discard);
      stream.setRawMode?.(false);
      stream.pause();
    };
    const onError = (error: Error) => {
      stop();
      reject(error);
    };
    // Stop reading, but keep swallowing input so the rest of a paste never reaches the shell.
    const finish = (settle: () => void) => {
      stream.off('data', onData);
      stream.on('data', discard);
      setTimeout(() => {
        stop();
        settle();
      }, drainMs);
    };
    const onData = (chunk: Buffer | string) => {
      const step = input.feed(chunk);
      if (step === 'cancel') {
        finish(() => {
          reject(cancelled(command));
        });
      } else if (step === 'submit') {
        finish(() => {
          try {
            resolve(input.token());
          } catch (error) {
            reject(error instanceof Error ? error : cancelled(command));
          }
        });
      }
    };
    stream.on('data', onData);
    stream.once('error', onError);
    stream.setRawMode?.(true);
    stream.resume();
  });

/** Read a pasted Claude setup token from a TTY without echoing it. */
export const readClaudeContainerToken = readHidden;
