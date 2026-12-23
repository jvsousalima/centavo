import { check, type Result } from '../check/check';
import { example } from '../example/company';
import { speak, type Language } from '../language';
import { readFiles, type Problem } from '../read/files';

export type Ask = { files: { name: string; bytes: Uint8Array }[] | null; language: Language };
export type Reply = { result: Result; problems: Problem[]; used: number } | { failed: string };

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  speak(data.language);
  try {
    const files = data.files ?? example().files.map(({ name, text }) => ({ name, bytes: new TextEncoder().encode(text) }));
    const read = readFiles(files);
    self.postMessage({ result: check(read), problems: read.problems, used: read.used } satisfies Reply);
  } catch (error) {
    self.postMessage({ failed: error instanceof Error ? error.message : String(error) } satisfies Reply);
  }
};
