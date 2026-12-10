import { describe, expect, it, vi } from 'vitest';
import { captureFilename, formatTimestamp, saveImage, type SaveEnv } from '../../src/tabs/Analyzer/capture';

const blob = new Blob(['png'], { type: 'image/png' });
const when = new Date(2026, 11, 3, 9, 5, 7); // local time: 3 December 2026, 09:05:07

describe('capture naming', () => {
  it('formats the timestamp in local time with zero padding', () => {
    expect(formatTimestamp(when)).toBe('2026-12-03 09:05:07');
  });

  it('names the file after the view and the time', () => {
    expect(captureFilename('spectrum', when)).toBe('pocket-audio-spectrum-20261203-090507.png');
    expect(captureFilename('scope', when)).toBe('pocket-audio-scope-20261203-090507.png');
  });
});

describe('saveImage', () => {
  const env = (over: Partial<SaveEnv> = {}) => ({ download: vi.fn(), ...over }) satisfies SaveEnv;

  it('shares the PNG as a file when the browser can', async () => {
    const e = env({ share: vi.fn().mockResolvedValue(undefined), canShare: vi.fn().mockReturnValue(true) });
    await expect(saveImage(blob, 'a.png', e)).resolves.toBe('shared');
    const data = vi.mocked(e.share!).mock.calls[0]![0];
    expect(data.files).toHaveLength(1);
    expect(data.files[0]!.name).toBe('a.png');
    expect(data.files[0]!.type).toBe('image/png');
    expect(e.download).not.toHaveBeenCalled();
  });

  it('calls share synchronously, so it still counts as part of the tap', () => {
    const share = vi.fn().mockResolvedValue(undefined);
    void saveImage(blob, 'a.png', env({ share }));
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('downloads when there is no Web Share API', async () => {
    const e = env();
    await expect(saveImage(blob, 'a.png', e)).resolves.toBe('downloaded');
    expect(e.download).toHaveBeenCalledWith(blob, 'a.png');
  });

  it('downloads when the browser cannot share files', async () => {
    const e = env({ share: vi.fn(), canShare: vi.fn().mockReturnValue(false) });
    await expect(saveImage(blob, 'a.png', e)).resolves.toBe('downloaded');
    expect(e.share).not.toHaveBeenCalled();
    expect(e.download).toHaveBeenCalledOnce();
  });

  it('does nothing more when the user closes the share sheet', async () => {
    const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
    const e = env({ share: vi.fn().mockRejectedValue(abort) });
    await expect(saveImage(blob, 'a.png', e)).resolves.toBe('cancelled');
    expect(e.download).not.toHaveBeenCalled();
  });

  it('falls back to a download when sharing fails for another reason', async () => {
    const denied = Object.assign(new Error('no gesture'), { name: 'NotAllowedError' });
    const e = env({ share: vi.fn().mockRejectedValue(denied) });
    await expect(saveImage(blob, 'a.png', e)).resolves.toBe('downloaded');
    expect(e.download).toHaveBeenCalledWith(blob, 'a.png');
  });
});
