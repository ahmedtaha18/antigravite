import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { VaultCastingView } from '../components/vault/VaultCastingView';
import { api } from '../lib/api';

vi.mock('../context/StudioContext', () => ({
  useStudio: () => ({
    project: {
      id: 'proj-test-1',
      title: 'Test Film',
      productionMedium: 'PHOTOREALISTIC_CINEMA',
      characters: [],
      locations: [],
      props: [],
      voiceProfiles: [],
      scenes: [],
    },
    addToast: vi.fn(),
    refreshProject: vi.fn(async () => {}),
  }),
}));

vi.mock('../components/layout/ExternalStudioBridgeModal', () => ({
  ExternalStudioBridgeModal: () => null,
}));

vi.mock('../components/vault/CastingBoothPanel', () => ({
  CastingBoothPanel: () => null,
}));

vi.mock('../lib/api', () => ({
  api: {
    listCharacters: vi.fn(async () => []),
    listLocations: vi.fn(async () => []),
    listProps: vi.fn(async () => []),
    listVoiceProfiles: vi.fn(async () => []),
    getFlowAutopilotStatus: vi.fn(async () => ({ connected: false, state: 'idle', busy: false })),
    peekFlowAutopilot: vi.fn(async () => ({ connected: false })),
    craftCharacterPrompt: vi.fn(async (_projectId: string, payload: any) => ({
      craftedPrompt: `${payload.origin || 'Egyptian'} ${payload.ageGroup || 'Adult'} ${payload.gender || 'Male'} ${payload.dramaticRole || 'Protagonist'}, medium=${payload.medium || 'LIVE_ACTION'}`,
      usedLlm: false,
    })),
  },
}));

describe('VaultCastingView Character Casting Fresh-Craft & Dropdown Auto-Sync', () => {
  beforeEach(() => {
    localStorage.setItem('cinecraft_vault_tab', 'characters');
    vi.clearAllMocks();
  });

  it('replaces promptTags cleanly with roughNotes: undefined, auto-syncs dropdowns, and keeps gender independent of name', async () => {
    render(<VaultCastingView />);

    const newBtn = await screen.findByTestId('new-character-btn');
    fireEvent.click(newBtn);

    const nameInput = (await screen.findByTestId('char-name-input')) as HTMLInputElement;
    const genderSelect = screen.getByTestId('char-gender-select') as HTMLSelectElement;
    const ageSelect = screen.getByTestId('char-age-select') as HTMLSelectElement;
    const originSelect = screen.getByTestId('char-origin-select') as HTMLSelectElement;
    const mediumSelect = screen.getByTestId('char-medium-select') as HTMLSelectElement;
    const tagsInput = screen.getByTestId('char-tags-input') as HTMLTextAreaElement;
    const craftBtn = screen.getByTestId('auto-craft-prompt-btn');

    // Changing name must not auto-change default gender ('Female') or call craftCharacterPrompt
    const initialGender = genderSelect.value;
    fireEvent.change(nameInput, { target: { value: 'Omar' } });
    expect(genderSelect.value).toBe(initialGender);
    expect(api.craftCharacterPrompt).not.toHaveBeenCalled();

    // Switching Gender dropdown to Male auto-crafts with roughNotes: undefined
    fireEvent.change(genderSelect, { target: { value: 'Male' } });
    await waitFor(() => {
      expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[0][1]).toMatchObject({
      gender: 'Male',
      roughNotes: undefined,
    });
    await waitFor(() => {
      expect(tagsInput.value).toContain('Male');
    });

    // Inject stale female tokens while Gender is Male, then click Auto-Craft Casting Prompt
    fireEvent.change(tagsInput, { target: { value: 'Egyptian female detective, female screen presence' } });
    fireEvent.click(craftBtn);
    await waitFor(() => {
      expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(2);
    });
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[1][1]).toMatchObject({
      gender: 'Male',
      roughNotes: undefined,
    });
    await waitFor(() => {
      expect(tagsInput.value).not.toContain('female');
      expect(tagsInput.value).toContain('Male');
    });

    // Changing Name to a typically female name must NOT auto-change Male gender
    fireEvent.change(nameInput, { target: { value: 'Layla' } });
    expect(genderSelect.value).toBe('Male');
    expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(2);

    // Changing Gender dropdown to Female auto-crafts cleanly without waiting for button click
    fireEvent.change(genderSelect, { target: { value: 'Female' } });
    await waitFor(() => {
      expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(3);
    });
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[2][1]).toMatchObject({
      gender: 'Female',
      roughNotes: undefined,
    });
    await waitFor(() => {
      expect(tagsInput.value).toContain('Female');
    });

    // Changing Age Group, Cultural Origin, and Medium also auto-sync
    fireEvent.change(ageSelect, { target: { value: 'Elderly' } });
    await waitFor(() => expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(4));
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[3][1]).toMatchObject({ ageGroup: 'Elderly' });

    fireEvent.change(originSelect, { target: { value: 'East Asian' } });
    await waitFor(() => expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(5));
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[4][1]).toMatchObject({ origin: 'East Asian' });

    fireEvent.change(mediumSelect, { target: { value: 'ANIME' } });
    await waitFor(() => expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(6));
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[5][1]).toMatchObject({ medium: 'ANIME' });

    // Custom origin triggers auto-sync on blur
    fireEvent.change(originSelect, { target: { value: '__CUSTOM__' } });
    const customOriginInput = (await screen.findByTestId('char-custom-origin-input')) as HTMLInputElement;
    fireEvent.change(customOriginInput, { target: { value: 'Andalusian' } });
    fireEvent.blur(customOriginInput);
    await waitFor(() => expect(api.craftCharacterPrompt).toHaveBeenCalledTimes(7));
    expect(vi.mocked(api.craftCharacterPrompt).mock.calls[6][1]).toMatchObject({ origin: 'Andalusian' });
  });
});
