/**
 * Microphone input. Implementation tracked in #5.
 *
 * Processing must be turned off: iOS auto-gain and noise suppression
 * distort pitch detection and level readings.
 */
export const RAW_MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
  video: false,
};

export interface MicHandle {
  source: MediaStreamAudioSourceNode;
  stop(): void;
}

export async function openMic(): Promise<MicHandle> {
  throw new Error('openMic not implemented — see #5');
}
