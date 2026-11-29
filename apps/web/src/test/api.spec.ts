import { describe, it, expect, beforeEach, vi } from 'vitest';
import { api, ApiError, onMissingCredential } from '../lib/api';
import { ProviderType, ExportPreset, TrackType } from '../types';

describe('Centralized Typed API Client Contract & Isolation', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('should correctly set and clear authentication tokens in localStorage', () => {
    api.setTokens({ accessToken: 'access_123', refreshToken: 'refresh_456' });
    expect(localStorage.getItem('cinecraft_access_token')).toBe('access_123');
    expect(localStorage.getItem('cinecraft_refresh_token')).toBe('refresh_456');

    api.clearTokens();
    expect(localStorage.getItem('cinecraft_access_token')).toBeNull();
    expect(localStorage.getItem('cinecraft_refresh_token')).toBeNull();
  });

  it('should correctly detect missing credential errors and extract provider type', () => {
    const error = new ApiError('No active API key found for provider RUNWAY. Please configure key.', 400);
    expect(error.isMissingCredential).toBe(true);
    expect(error.missingProvider).toBe(ProviderType.RUNWAY);
  });

  it('should notify missing credential event listeners when ApiError is thrown', async () => {
    let triggeredProvider: ProviderType | undefined;
    const unsubscribe = onMissingCredential((provider) => {
      triggeredProvider = provider;
    });

    // Mock global fetch to return 400 with missing credential message
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ message: 'No active API key found for provider ELEVENLABS in vault.' }),
    } as any);

    await expect(api.dispatchAiJob('proj_1', {
      jobType: 'AI_AUDIO_SPEECH',
      providerType: ProviderType.ELEVENLABS,
      prompt: 'Hello cinematic world',
    })).rejects.toThrow();

    expect(triggeredProvider).toBe(ProviderType.ELEVENLABS);
    unsubscribe();
  });

  it('should format requests with proper endpoints and auth headers', async () => {
    api.setTokens({ accessToken: 'token_abc', refreshToken: 'token_xyz' });

    let capturedUrl = '';
    let capturedHeaders: any = {};

    global.fetch = vi.fn().mockImplementation((url, options) => {
      capturedUrl = url;
      capturedHeaders = options.headers;
      return Promise.resolve({
        ok: true,
        text: async () => JSON.stringify({ id: 'proj_1', title: 'Test Project' }),
      });
    });

    const res = await api.getProject('proj_1');
    expect(res.title).toBe('Test Project');
    expect(capturedUrl).toContain('/projects/proj_1');
    expect(capturedHeaders['Authorization']).toBe('Bearer token_abc');
    expect(capturedHeaders['Content-Type']).toBe('application/json');
  });
});
