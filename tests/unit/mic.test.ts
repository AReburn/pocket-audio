import { describe, expect, it, vi } from 'vitest';
import { MicError, RAW_MIC_CONSTRAINTS, createMicPool, toMicError, type MicEnv } from '../../src/audio/mic';

class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  stop = vi.fn(() => {
    this.readyState = 'ended';
  });
}

function fakeStream() {
  const track = new FakeTrack();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  return { stream, track };
}

function setup(overrides: Partial<MicEnv> = {}) {
  const streams: ReturnType<typeof fakeStream>[] = [];
  const sessionTypes: string[] = [];
  const getUserMedia = vi.fn(async () => {
    const s = fakeStream();
    streams.push(s);
    return s.stream;
  });
  const createSource = vi.fn(() => ({ disconnect: vi.fn() }) as unknown as MediaStreamAudioSourceNode);
  const pool = createMicPool({
    getUserMedia,
    createSource,
    secure: true,
    setSessionType: (t) => void sessionTypes.push(t),
    ...overrides,
  });
  return { pool, streams, getUserMedia, createSource, sessionTypes };
}

describe('mic pool', () => {
  it('requests raw (unprocessed) audio', async () => {
    const { pool, getUserMedia } = setup();
    await pool.open();
    expect(getUserMedia).toHaveBeenCalledWith(RAW_MIC_CONSTRAINTS);
    expect(RAW_MIC_CONSTRAINTS.audio).toEqual({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  });

  it('shares one stream between users and stops tracks after the last one', async () => {
    const { pool, streams, getUserMedia, createSource, sessionTypes } = setup();
    const [a, b] = await Promise.all([pool.open(), pool.open()]);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(createSource).toHaveBeenCalledTimes(2);
    expect(a.source).not.toBe(b.source);
    expect(pool.users.value).toBe(2);
    expect(sessionTypes).toEqual(['play-and-record']);

    a.stop();
    a.stop(); // idempotent
    expect(a.source.disconnect).toHaveBeenCalledTimes(1);
    expect(pool.users.value).toBe(1);
    expect(streams[0]!.track.stop).not.toHaveBeenCalled();

    b.stop();
    expect(pool.users.value).toBe(0);
    expect(streams[0]!.track.stop).toHaveBeenCalled();
    expect(sessionTypes).toEqual(['play-and-record', 'playback']);
  });

  it('requests a fresh stream after release or when the track ended', async () => {
    const { pool, streams, getUserMedia } = setup();
    (await pool.open()).stop();
    const h = await pool.open();
    expect(getUserMedia).toHaveBeenCalledTimes(2);

    streams[1]!.track.readyState = 'ended'; // e.g. device unplugged
    const h2 = await pool.open();
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    h.stop();
    h2.stop();
    expect(streams[2]!.track.stop).toHaveBeenCalled();
  });

  it('maps a denial to MicError and restores the playback session', async () => {
    const { pool, sessionTypes } = setup({
      getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')),
    });
    const err = await pool.open().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MicError);
    expect((err as MicError).reason).toBe('denied');
    expect(pool.users.value).toBe(0);
    expect(sessionTypes).toEqual(['play-and-record', 'playback']);
  });

  it('reports insecure or unsupported when getUserMedia is missing', async () => {
    await expect(setup({ getUserMedia: undefined, secure: false }).pool.open()).rejects.toMatchObject({ reason: 'insecure' });
    await expect(setup({ getUserMedia: undefined }).pool.open()).rejects.toMatchObject({ reason: 'unsupported' });
  });

  it('resumes audio output before requesting the mic', async () => {
    const order: string[] = [];
    const { pool } = setup({
      resume: () => void order.push('resume'),
      getUserMedia: async () => {
        order.push('gum');
        return fakeStream().stream;
      },
    });
    await pool.open();
    expect(order).toEqual(['resume', 'gum']);
  });
});

describe('toMicError', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['NotFoundError', 'unavailable'],
    ['OverconstrainedError', 'unavailable'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
    ['WeirdError', 'unknown'],
  ])('%s → %s', (name, reason) => {
    expect(toMicError(new DOMException('x', name)).reason).toBe(reason);
  });

  it('reports a denial on an insecure page as insecure', () => {
    expect(toMicError(new DOMException('x', 'NotAllowedError'), false).reason).toBe('insecure');
  });

  it('handles non-errors and passes MicErrors through', () => {
    expect(toMicError('boom').reason).toBe('unknown');
    const e = new MicError('busy');
    expect(toMicError(e)).toBe(e);
  });

  it('tells the user how to re-enable access on iPhone', () => {
    const e = new MicError('denied');
    expect(e.message).toMatch(/microphone/i);
    expect(e.help).toMatch(/Settings → .*Safari → Microphone/);
  });
});
