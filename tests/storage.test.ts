import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

const axiosMock = vi.fn();
vi.mock('axios', () => ({ default: (...args: unknown[]) => axiosMock(...args) }));

const { downloadAudio } = await import('../src/services/storage.js');

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  axiosMock.mockReset();
});

describe('downloadAudio cleanup', () => {
  it('removes a partial file when the response stream fails', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jowcm-storage-'));
    tempDirs.push(dir);
    const destination = path.join(dir, 'partial.mp3');
    const stream = new PassThrough();
    axiosMock.mockResolvedValue({ data: stream });

    const download = downloadAudio('https://twilio.test/recording.mp3', destination);
    stream.write(Buffer.from('partial'));
    stream.destroy(new Error('stream interrupted'));

    await expect(download).rejects.toThrow('stream interrupted');
    await new Promise((resolve) => setImmediate(resolve));
    expect(fs.existsSync(destination)).toBe(false);
  });
});
