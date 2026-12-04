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
    createProp: vi.fn(async (data: any) => ({ id: 'prop-draft-1', ...data })),
    linkPropToProject: vi.fn(async () => ({ success: true })),
    listVoiceProfiles: vi.fn(async () => []),
    getFlowAutopilotStatus: vi.fn(async () => ({ connected: false, state: 'idle', busy: false })),
    peekFlowAutopilot: vi.fn(async () => ({ connected: false })),
    craftCharacterPrompt: vi.fn(async (_projectId: string, payload: any) => ({
      craftedPrompt: `${payload.origin || 'Egyptian'} ${payload.ageGroup || 'Adult'} ${payload.gender || 'Male'} ${payload.dramaticRole || 'Protagonist'}, medium=${payload.medium || 'LIVE_ACTION'}`,
      usedLlm: false,
    })),
    craftVisualAssetPrompt: vi.fn(async (_projectId: string, payload: any) => ({
      craftedPrompt:
        payload.assetType === 'PROP'
          ? `${payload.name}, ergonomic industrial composite hand tool, entire object completely visible inside frame`
          : `${payload.name}, sweeping wide-angle architectural establishing shot`,
      source: 'DETERMINISTIC_FOUNDRY',
    })),
    generateLocationConceptArt: vi.fn(async () => ({
      imageUrl: 'http://localhost:9000/cinecraft-assets/loc-flow-16x9.webp',
      revisedPrompt: 'Sector 4 Neon Rooftop, Heavy rain',
      source: 'FLOW_AUTOPILOT' as const,
      flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-123',
    })),
    generateLocationConceptCandidates: vi.fn(async () => ({
      candidates: [
        {
          index: 0 as const,
          archetypeLabel: 'Take 1: Wide Establishing',
          imageUrl: 'http://localhost:9000/cinecraft-assets/loc-opt-1.webp',
          s3Key: 'loc-1.webp',
          seed: 101,
          providerUsed: 'FLOW_NANO_BANANA_2.1',
          modelUsed: 'nano-banana-2.1',
        },
        {
          index: 1 as const,
          archetypeLabel: 'Take 2: Dramatic Volumetric',
          imageUrl: 'http://localhost:9000/cinecraft-assets/loc-opt-2.webp',
          s3Key: 'loc-2.webp',
          seed: 202,
          providerUsed: 'FLOW_NANO_BANANA_2.1',
          modelUsed: 'nano-banana-2.1',
        },
        {
          index: 2 as const,
          archetypeLabel: 'Take 3: Atmospheric Detail',
          imageUrl: 'http://localhost:9000/cinecraft-assets/loc-opt-3.webp',
          s3Key: 'loc-3.webp',
          seed: 303,
          providerUsed: 'FLOW_NANO_BANANA_2.1',
          modelUsed: 'nano-banana-2.1',
        },
      ],
      urls: [
        'http://localhost:9000/cinecraft-assets/loc-opt-1.webp',
        'http://localhost:9000/cinecraft-assets/loc-opt-2.webp',
        'http://localhost:9000/cinecraft-assets/loc-opt-3.webp',
      ],
      provider: 'FLOW_NANO_BANANA_2.1' as const,
    })),
    regenerateSingleLocationConceptCandidate: vi.fn(async (_projectId: string, payload: any) => ({
      candidate: {
        index: payload.takeIndex,
        archetypeLabel: 'Take 2: Dramatic Volumetric',
        imageUrl: 'http://localhost:9000/cinecraft-assets/loc-opt-2-retry.webp',
        s3Key: 'loc-2-retry.webp',
        seed: 999,
        providerUsed: 'FLOW_NANO_BANANA_2.1',
        modelUsed: 'nano-banana-2.1',
      },
      urls: ['http://localhost:9000/cinecraft-assets/loc-opt-2-retry.webp'],
      provider: 'FLOW_NANO_BANANA_2.1' as const,
    })),
    generatePropConceptCandidates: vi.fn(async () => ({
      candidates: [
        {
          index: 0 as const,
          archetypeLabel: 'Take 1: Studio Hero Angle',
          imageUrl: 'http://localhost:9000/cinecraft-assets/prop-opt-1.webp',
          s3Key: 'prop-1.webp',
          seed: 401,
          providerUsed: 'FLOW_NANO_BANANA_2.1',
          modelUsed: 'nano-banana-2.1',
        },
        {
          index: 1 as const,
          archetypeLabel: 'Take 2: Dramatic Rim Light',
          imageUrl: 'http://localhost:9000/cinecraft-assets/prop-opt-2.webp',
          s3Key: 'prop-2.webp',
          seed: 402,
          providerUsed: 'FLOW_NANO_BANANA_2.1',
          modelUsed: 'nano-banana-2.1',
        },
        {
          index: 2 as const,
          archetypeLabel: 'Take 3: Macro Detail View',
          imageUrl: 'http://localhost:9000/cinecraft-assets/prop-opt-3.webp',
          s3Key: 'prop-3.webp',
          seed: 403,
          providerUsed: 'FLOW_NANO_BANANA_2.1',
          modelUsed: 'nano-banana-2.1',
        },
      ],
      urls: [
        'http://localhost:9000/cinecraft-assets/prop-opt-1.webp',
        'http://localhost:9000/cinecraft-assets/prop-opt-2.webp',
        'http://localhost:9000/cinecraft-assets/prop-opt-3.webp',
      ],
      provider: 'FLOW_NANO_BANANA_2.1' as const,
    })),
    regenerateSinglePropConceptCandidate: vi.fn(async (_projectId: string, payload: any) => ({
      candidate: {
        index: payload.takeIndex,
        archetypeLabel: 'Take 2: Dramatic Rim Light',
        imageUrl: 'http://localhost:9000/cinecraft-assets/prop-opt-2-retry.webp',
        s3Key: 'prop-2-retry.webp',
        seed: 888,
        providerUsed: 'FLOW_NANO_BANANA_2.1',
        modelUsed: 'nano-banana-2.1',
      },
      urls: ['http://localhost:9000/cinecraft-assets/prop-opt-2-retry.webp'],
      provider: 'FLOW_NANO_BANANA_2.1' as const,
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

  it('renders Flow Autopilot bar, 16:9 preview, 3-option picker, and single-take retry inside Location modal', async () => {
    localStorage.setItem('cinecraft_vault_tab', 'locations');
    vi.mocked(api.getFlowAutopilotStatus).mockResolvedValue({
      connected: true,
      state: 'connected',
      busy: false,
      visible: false,
      currentStep: null,
      lastError: null,
    } as any);

    render(<VaultCastingView />);

    const newLocBtn = await screen.findByTestId('new-location-btn');
    fireEvent.click(newLocBtn);

    const flowBar = await screen.findByTestId('loc-flow-autopilot-bar');
    expect(flowBar).toBeTruthy();
    expect(screen.getByTestId('loc-flow-state-badge').textContent).toContain('Flow Connected');

    const flowToggle = screen.getByTestId('loc-flow-opt-in-toggle') as HTMLInputElement;
    fireEvent.click(flowToggle);
    expect(flowToggle.checked).toBe(true);

    const flowUrlInput = screen.getByTestId('loc-flow-project-url-input') as HTMLInputElement;
    fireEvent.change(flowUrlInput, {
      target: { value: 'https://labs.google/fx/tools/flow/project/loc-123' },
    });

    fireEvent.change(screen.getByTestId('loc-name-input'), {
      target: { value: 'Sector 4 Neon Rooftop' },
    });
    fireEvent.change(screen.getByTestId('loc-atmosphere-input'), {
      target: { value: 'Heavy rain, neon reflections' },
    });

    fireEvent.click(screen.getByTestId('loc-ai-concept-art-btn'));

    await waitFor(() => {
      expect(api.generateLocationConceptCandidates).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(api.generateLocationConceptCandidates).mock.calls[0][0]).toBe('proj-test-1');
    expect(vi.mocked(api.generateLocationConceptCandidates).mock.calls[0][1]).toMatchObject({
      name: 'Sector 4 Neon Rooftop',
      atmosphere: 'Heavy rain, neon reflections',
      aspectRatio: '16:9',
      useFlowAutopilot: true,
      useFlow: true,
      flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-123',
    });

    // Live preview banner + 3-option grid render and option 0 is auto-locked
    expect(await screen.findByTestId('loc-candidates-grid')).toBeTruthy();
    expect(screen.getByTestId('loc-preview-banner')).toBeTruthy();
    expect(screen.getByTestId('loc-active-ref-badge').textContent).toContain('ACTIVE LOCATION REFERENCE');
    expect((screen.getByTestId('loc-day-variant-url-input') as HTMLInputElement).value).toBe(
      'http://localhost:9000/cinecraft-assets/loc-opt-1.webp',
    );

    // Selecting option 2 updates the active reference URL and preview
    fireEvent.click(screen.getByTestId('loc-candidate-card-1'));
    expect((screen.getByTestId('loc-day-variant-url-input') as HTMLInputElement).value).toBe(
      'http://localhost:9000/cinecraft-assets/loc-opt-2.webp',
    );

    // Retrying option 2 replaces only take 1 and updates the selected URL
    fireEvent.click(screen.getByTestId('loc-retry-take-btn-1'));
    await waitFor(() => {
      expect(api.regenerateSingleLocationConceptCandidate).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(api.regenerateSingleLocationConceptCandidate).mock.calls[0][1]).toMatchObject({
      takeIndex: 1,
      aspectRatio: '16:9',
      useFlowAutopilot: true,
    });
    await waitFor(() => {
      expect((screen.getByTestId('loc-day-variant-url-input') as HTMLInputElement).value).toBe(
        'http://localhost:9000/cinecraft-assets/loc-opt-2-retry.webp',
      );
    });
  });

  it('renders Flow Autopilot bar, 16:9 preview, 3-option picker, single-take retry & auto-draft Bridge inside Prop modal', async () => {
    localStorage.setItem('cinecraft_vault_tab', 'props');
    vi.mocked(api.getFlowAutopilotStatus).mockResolvedValue({
      connected: true,
      state: 'connected',
      busy: false,
      visible: false,
      currentStep: null,
      lastError: null,
    } as any);

    render(<VaultCastingView />);

    const newPropBtn = await screen.findByTestId('new-prop-btn');
    fireEvent.click(newPropBtn);

    const flowBar = await screen.findByTestId('prop-flow-autopilot-bar');
    expect(flowBar).toBeTruthy();
    expect(screen.getByTestId('prop-flow-state-badge').textContent).toContain('Flow Connected');

    const flowToggle = screen.getByTestId('prop-flow-opt-in-toggle') as HTMLInputElement;
    fireEvent.click(flowToggle);
    expect(flowToggle.checked).toBe(true);

    const flowUrlInput = screen.getByTestId('prop-flow-project-url-input') as HTMLInputElement;
    fireEvent.change(flowUrlInput, {
      target: { value: 'https://labs.google/fx/tools/flow/project/prop-123' },
    });

    fireEvent.change(screen.getByTestId('prop-name-input'), {
      target: { value: 'Chronos Brass Key' },
    });
    fireEvent.change(screen.getByTestId('prop-desc-input'), {
      target: { value: 'Engraved brass key with glowing cyan core' },
    });

    fireEvent.click(screen.getByTestId('prop-ai-concept-art-btn'));

    await waitFor(() => {
      expect(api.generatePropConceptCandidates).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(api.generatePropConceptCandidates).mock.calls[0][0]).toBe('proj-test-1');
    expect(vi.mocked(api.generatePropConceptCandidates).mock.calls[0][1]).toMatchObject({
      name: 'Chronos Brass Key',
      description: 'Engraved brass key with glowing cyan core',
      aspectRatio: '16:9',
      useFlowAutopilot: true,
      useFlow: true,
      flowProjectUrl: 'https://labs.google/fx/tools/flow/project/prop-123',
    });

    expect(await screen.findByTestId('prop-candidates-grid')).toBeTruthy();
    expect(screen.getByTestId('prop-preview-banner')).toBeTruthy();
    expect(screen.getByTestId('prop-active-ref-badge').textContent).toContain('ACTIVE PROP REFERENCE');
    expect((screen.getByTestId('prop-reference-url-input') as HTMLInputElement).value).toBe(
      'http://localhost:9000/cinecraft-assets/prop-opt-1.webp',
    );

    // Selecting option 2 updates referenceUrl and preview
    fireEvent.click(screen.getByTestId('prop-candidate-card-1'));
    expect((screen.getByTestId('prop-reference-url-input') as HTMLInputElement).value).toBe(
      'http://localhost:9000/cinecraft-assets/prop-opt-2.webp',
    );

    // Retrying option 2 updates only take 1 and refreshes referenceUrl
    fireEvent.click(screen.getByTestId('prop-retry-take-btn-1'));
    await waitFor(() => {
      expect(api.regenerateSinglePropConceptCandidate).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(api.regenerateSinglePropConceptCandidate).mock.calls[0][1]).toMatchObject({
      takeIndex: 1,
      aspectRatio: '16:9',
      useFlowAutopilot: true,
    });
    await waitFor(() => {
      expect((screen.getByTestId('prop-reference-url-input') as HTMLInputElement).value).toBe(
        'http://localhost:9000/cinecraft-assets/prop-opt-2-retry.webp',
      );
    });

    // Clicking Bridge on unsaved Prop auto-creates and links draft Prop first
    fireEvent.click(screen.getByTestId('prop-bridge-btn'));
    await waitFor(() => {
      expect(api.createProp).toHaveBeenCalledTimes(1);
      expect(api.linkPropToProject).toHaveBeenCalledWith('proj-test-1', 'prop-draft-1');
    });
  });

  it('crafts and auto-syncs Location and Prop prompt tags via Craft Prompt buttons', async () => {
    localStorage.setItem('cinecraft_vault_tab', 'locations');
    vi.mocked(api.generateLocationConceptCandidates).mockResolvedValueOnce({
      candidates: [
        {
          index: 0,
          archetypeLabel: 'Take 1: Wide Establishing',
          imageUrl: 'http://localhost:9000/cinecraft-assets/loc-crafted.webp',
          s3Key: 'loc-crafted.webp',
          seed: 511,
          providerUsed: 'POLLINATIONS_FREE',
          modelUsed: 'flux',
        },
      ],
      provider: 'POLLINATIONS_FALLBACK',
      craftedPrompt: 'Old Cairo Rooftop, sweeping wide-angle architectural establishing shot, lantern glow',
    });

    render(<VaultCastingView />);
    fireEvent.click(await screen.findByTestId('new-location-btn'));
    fireEvent.change(await screen.findByTestId('loc-name-input'), {
      target: { value: 'Old Cairo Rooftop' },
    });
    fireEvent.change(screen.getByTestId('loc-atmosphere-input'), {
      target: { value: 'Warm amber street lanterns at dusk' },
    });

    fireEvent.click(screen.getByTestId('craft-loc-prompt-btn'));
    await waitFor(() => {
      expect(api.craftVisualAssetPrompt).toHaveBeenCalledWith('proj-test-1', {
        assetType: 'LOCATION',
        name: 'Old Cairo Rooftop',
        description: 'Warm amber street lanterns at dusk',
        visualStyle: 'PHOTOREALISTIC_CINEMA',
      });
    });
    await waitFor(() => {
      expect((screen.getByTestId('loc-tags-input') as HTMLTextAreaElement).value).toContain(
        'Old Cairo Rooftop, sweeping wide-angle architectural establishing shot',
      );
    });

    // Clearing promptTags and generating auto-syncs craftedPrompt back into loc-tags-input
    fireEvent.change(screen.getByTestId('loc-tags-input'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('loc-ai-concept-art-btn'));
    await waitFor(() => {
      expect((screen.getByTestId('loc-tags-input') as HTMLTextAreaElement).value).toBe(
        'Old Cairo Rooftop, sweeping wide-angle architectural establishing shot, lantern glow',
      );
    });

    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(await screen.findByTestId('vault-tab-props'));
    fireEvent.click(await screen.findByTestId('new-prop-btn'));
    fireEvent.change(await screen.findByTestId('prop-name-input'), {
      target: { value: 'Obsidian Pry-Lever' },
    });
    fireEvent.change(screen.getByTestId('prop-desc-input'), {
      target: { value: 'Heavy black obsidian composite tool' },
    });
    fireEvent.click(screen.getByTestId('craft-prop-prompt-btn'));
    await waitFor(() => {
      expect(api.craftVisualAssetPrompt).toHaveBeenCalledWith('proj-test-1', {
        assetType: 'PROP',
        name: 'Obsidian Pry-Lever',
        description: 'Heavy black obsidian composite tool',
        visualStyle: 'PHOTOREALISTIC_CINEMA',
      });
    });
    await waitFor(() => {
      expect((screen.getByTestId('prop-tags-input') as HTMLTextAreaElement).value).toContain(
        'Obsidian Pry-Lever, ergonomic industrial composite hand tool',
      );
    });
  });
});
