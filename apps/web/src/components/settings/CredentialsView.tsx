import React, { useState, useEffect } from 'react';
import { UserCredential, ProviderType, FinOpsUsageOverview } from '../../types';
import { api } from '../../lib/api';
import { useStudio } from '../../context/StudioContext';
import {
  KeyRound,
  ShieldCheck,
  Plus,
  Trash2,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Loader2,
  ArrowLeft,
  DollarSign,
  AlertTriangle,
  Lock,
  Pencil,
  Activity,
} from 'lucide-react';

interface CredentialsViewProps {
  onBack: () => void;
}

function formatDisplayUrl(url?: string | null): string {
  if (!url) return '';
  let cleaned = url.trim();
  const mdMatch = cleaned.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (mdMatch?.[1]) {
    cleaned = mdMatch[1].trim();
  }
  return cleaned.replace(/\/+$/, '');
}

export const CredentialsView: React.FC<CredentialsViewProps> = ({ onBack }) => {
  const { project, addToast } = useStudio();
  const [credentials, setCredentials] = useState<UserCredential[]>([]);
  const [overview, setOverview] = useState<FinOpsUsageOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [isTestingImage, setIsTestingImage] = useState(false);
  const [isTestingAllEngines, setIsTestingAllEngines] = useState(false);
  const [isAutoHealingAll, setIsAutoHealingAll] = useState(false);
  const [imageTestResult, setImageTestResult] = useState<Awaited<ReturnType<typeof api.testImagePipeline>> | null>(null);
  const [allEnginesResult, setAllEnginesResult] = useState<Awaited<ReturnType<typeof api.testAllEngines>> | null>(null);
  const [autoHealedByCred, setAutoHealedByCred] = useState<
    Record<string, { fromModel: string; toModel: string; healedAt: string }>
  >({});
  const [credFeedback, setCredFeedback] = useState<
    Record<string, { type: 'success' | 'error'; message: string }>
  >({});
  const [formError, setFormError] = useState<string | null>(null);

  // New Credential Form
  const [showAddForm, setShowAddForm] = useState(false);
  const [provider, setProvider] = useState<ProviderType>(ProviderType.RUNWAY);
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [monthlyBudget, setMonthlyBudget] = useState('50.00');
  const [isSaving, setIsSaving] = useState(false);

  // Edit Credential Modal
  const [editingCred, setEditingCred] = useState<UserCredential | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editEndpointUrl, setEditEndpointUrl] = useState('');
  const [editDefaultModel, setEditDefaultModel] = useState('');
  const [editPriority, setEditPriority] = useState('0');
  const [editMonthlyBudget, setEditMonthlyBudget] = useState('');
  const [editApiKey, setEditApiKey] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);

  useEffect(() => {
    loadCredentials();
  }, []);

  const loadCredentials = async () => {
    setIsLoading(true);
    try {
      const [creds, ov] = await Promise.all([
        api.listCredentials(),
        api.getGlobalFinOpsOverview().catch(() => null),
      ]);
      setCredentials(creds);
      setOverview(ov);
    } catch (err: any) {
      addToast(`Failed to load credentials: ${err.message}`, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      setFormError('API key or secret token cannot be empty.');
      return;
    }

    setIsSaving(true);
    setFormError(null);
    try {
      await api.createCredential({
        provider,
        label: label.trim() || `${provider} Key`,
        apiKey: apiKey.trim(),
        endpointUrl: endpointUrl.trim() || undefined,
        defaultModel: defaultModel.trim() || undefined,
        monthlyBudgetUsd: parseFloat(monthlyBudget) || undefined,
      });
      addToast(`Encrypted key for ${provider} added to vault! Click Verify to test live connectivity.`, 'success');
      setShowAddForm(false);
      setApiKey('');
      setLabel('');
      setEndpointUrl('');
      setDefaultModel('');
      await loadCredentials();
    } catch (err: any) {
      const reason = err?.message || String(err);
      setFormError(reason);
      addToast(`Save failed: ${reason}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleVerify = async (id: string) => {
    setVerifyingId(id);
    setCredFeedback((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    try {
      const res = await api.verifyCredential(id);
      const isOk = Boolean(res.valid || res.verified);
      if (isOk) {
        if (res.autoHealed) {
          setAutoHealedByCred((prev) => ({ ...prev, [id]: res.autoHealed! }));
        }
        const msg = res.message || 'API key verified with live provider!';
        setCredFeedback((prev) => ({ ...prev, [id]: { type: 'success', message: msg } }));
        addToast(msg, 'success');
      } else {
        const msg = res.error || res.message || 'Verification failed. Invalid token.';
        setCredFeedback((prev) => ({ ...prev, [id]: { type: 'error', message: msg } }));
        addToast(msg, 'error');
      }
      await loadCredentials();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setCredFeedback((prev) => ({ ...prev, [id]: { type: 'error', message: msg } }));
      addToast(`Verification error: ${msg}`, 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleProbe = async (cred: UserCredential) => {
    setProbingId(cred.id);
    try {
      const res = await api.probeCredential(cred.id, {
        modelId: cred.defaultModel || undefined,
        capability: 'IMAGE',
      });
      const capSummary = res.capabilities
        .map((c) => `${c.capability}:${c.status}${c.cooldownRemainingSec > 0 ? `(${c.cooldownRemainingSec}s)` : ''}`)
        .join(' | ');
      const routeLines = res.routes
        .map((r) => `• [${r.status}] ${r.subProvider} (${r.model}) -> ${r.route} [${r.httpStatus}: ${r.reason}]`)
        .join('\n');
      const msg = [
        `Pre-Flight Probe (${res.protocol}) — Overall: ${res.summary.overallReady ? 'READY' : 'NOT READY'} (${res.summary.readyRoutes} ready, ${res.summary.blockedRoutes} blocked)`,
        `Auth: ${res.auth.ok ? 'OK' : 'FAILED'} — ${res.auth.message}`,
        `Capabilities: ${capSummary}`,
        routeLines,
      ].join('\n');
      setCredFeedback((prev) => ({
        ...prev,
        [cred.id]: { type: res.summary.overallReady ? 'success' : 'error', message: msg },
      }));
      if (res.autoHealed) {
        setAutoHealedByCred((prev) => ({ ...prev, [cred.id]: res.autoHealed! }));
      }
      if (res.summary.overallReady || res.autoHealed) {
        await loadCredentials();
      }
      addToast(
        res.autoHealed
          ? `⚡ Auto-Healed ${cred.provider}: ${res.autoHealed.fromModel} → ${res.autoHealed.toModel}`
          : res.summary.overallReady
            ? `Probe passed: ${res.summary.readyRoutes} route(s) ready.`
            : `Probe found ${res.summary.blockedRoutes} blocked route(s).`,
        res.summary.overallReady ? 'success' : 'error',
      );
    } catch (err: any) {
      const msg = err?.message || String(err);
      setCredFeedback((prev) => ({ ...prev, [cred.id]: { type: 'error', message: msg } }));
      addToast(`Probe error: ${msg}`, 'error');
    } finally {
      setProbingId(null);
    }
  };

  const handleAutoHealAll = async () => {
    setIsAutoHealingAll(true);
    try {
      const res = await api.autoHealAllProviders();
      const nextHealed: Record<string, { fromModel: string; toModel: string; healedAt: string }> = {};
      for (const item of res.results || []) {
        if (item.autoHealed) {
          nextHealed[item.credentialId] = item.autoHealed;
        }
      }
      if (Object.keys(nextHealed).length > 0) {
        setAutoHealedByCred((prev) => ({ ...prev, ...nextHealed }));
      }
      await loadCredentials();
      addToast(
        res.healedCount > 0
          ? `⚡ Auto-Healed ${res.healedCount} of ${res.totalChecked} provider(s) and saved to Vault.`
          : `Checked ${res.totalChecked} provider(s) — all models healthy.`,
        'success',
      );
    } catch (err: any) {
      addToast(`Auto-Heal failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsAutoHealingAll(false);
    }
  };

  const handleSyncBalance = async (id: string) => {
    setSyncingId(id);
    try {
      const res = await api.syncCredentialBalance(id);
      const msg = `Remaining balance synced: $${res.remainingBalanceUsd?.toFixed(2) || '0.00'}`;
      setCredFeedback((prev) => ({ ...prev, [id]: { type: 'success', message: msg } }));
      addToast(msg, 'success');
      await loadCredentials();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setCredFeedback((prev) => ({ ...prev, [id]: { type: 'error', message: msg } }));
      addToast(`Sync error: ${msg}`, 'error');
    } finally {
      setSyncingId(null);
    }
  };

  const resolveDiagnosticProjectId = async (): Promise<string | null> => {
    if (project?.id) return project.id;
    try {
      const projects = await api.listProjects();
      return projects?.[0]?.id || null;
    } catch {
      return null;
    }
  };

  const handleTestImagePipeline = async () => {
    setIsTestingImage(true);
    try {
      const pid = await resolveDiagnosticProjectId();
      if (!pid) {
        addToast('Create or open a project first to run the diagnostic pipeline.', 'info');
        return;
      }
      const res = await api.testImagePipeline(pid);
      setImageTestResult(res);
      addToast(`Image Pipeline Ready (${res.providerUsed} • ${res.latencyMs}ms)`, 'success');
    } catch (err: any) {
      addToast(`Image Pipeline Test failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsTestingImage(false);
    }
  };

  const handleTestAllEngines = async () => {
    setIsTestingAllEngines(true);
    try {
      const pid = await resolveDiagnosticProjectId();
      if (!pid) {
        addToast('Create or open a project first to run the full 3-engine probe.', 'info');
        return;
      }
      const res = await api.testAllEngines(pid);
      setAllEnginesResult(res);
      addToast(`Full Studio Health Probe complete (Text: ${res.text.status}, Image: ${res.image.status}, TTS: ${res.tts.status})`, 'success');
    } catch (err: any) {
      addToast(`3-Engine Probe failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsTestingAllEngines(false);
    }
  };

  const openEditModal = (cred: UserCredential) => {
    setEditingCred(cred);
    setEditLabel(cred.label || '');
    setEditEndpointUrl(cred.endpointUrl || '');
    setEditDefaultModel(cred.defaultModel || '');
    setEditPriority(String(cred.priority ?? 0));
    setEditMonthlyBudget(
      cred.monthlyBudgetUsd !== null && cred.monthlyBudgetUsd !== undefined
        ? String(cred.monthlyBudgetUsd)
        : '',
    );
    setEditApiKey('');
  };

  const handleUpdateCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCred) return;
    setIsUpdating(true);
    try {
      await api.updateCredential(editingCred.id, {
        label: editLabel.trim() || editingCred.label,
        endpointUrl: editEndpointUrl.trim(),
        defaultModel: editDefaultModel.trim(),
        priority: parseInt(editPriority, 10) || 0,
        monthlyBudgetUsd: editMonthlyBudget.trim() ? parseFloat(editMonthlyBudget) : undefined,
        ...(editApiKey.trim() ? { apiKey: editApiKey.trim() } : {}),
      });
      addToast(`Updated credential "${editLabel.trim() || editingCred.label}".`, 'success');
      setEditingCred(null);
      await loadCredentials();
    } catch (err: any) {
      addToast(`Update failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Permanently delete this encrypted key from the Vault?')) return;
    try {
      await api.deleteCredential(id);
      addToast('Credential deleted.', 'info');
      await loadCredentials();
    } catch (err: any) {
      addToast(`Delete failed: ${err.message}`, 'error');
    }
  };

  return (
    <div className="min-h-screen bg-[#07090f] text-slate-100 flex flex-col">
      {/* Header */}
      <header className="h-16 border-b border-slate-800 px-8 flex items-center justify-between bg-slate-950/60 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Studio</span>
          </button>
          <div className="h-4 w-px bg-slate-800" />
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-amber-400" />
            <h1 className="text-sm font-bold text-slate-100">Global AI Provider Vault & FinOps</h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="test-image-pipeline-btn"
            disabled={isTestingImage}
            onClick={handleTestImagePipeline}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-cyan-500/40 text-cyan-300 text-xs font-semibold rounded-xl disabled:opacity-50"
          >
            {isTestingImage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
            Test Image Pipeline
          </button>
          <button
            type="button"
            data-testid="test-all-engines-btn"
            disabled={isTestingAllEngines}
            onClick={handleTestAllEngines}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-violet-500/40 text-violet-300 text-xs font-semibold rounded-xl disabled:opacity-50"
          >
            {isTestingAllEngines ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            Run Full Studio Health Probe (Text + Image + Voice)
          </button>
          <button
            onClick={() => setShowAddForm(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 text-xs font-bold rounded-xl shadow-lg shadow-amber-500/10 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Provider Key
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-8 space-y-8">
        {/* Global FinOps Overview Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
          <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>All-Time Platform AI Spend</span>
              <DollarSign className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-slate-100">
              ${(overview?.globalTotalSpendUSD || 0).toFixed(3)}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Aggregated across all production workspaces</p>
          </div>

          <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>Configured Provider Keys</span>
              <KeyRound className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-amber-400">
              {credentials.length} Active Keys
            </div>
            <p className="text-[11px] text-slate-500 mt-1">AES-256-GCM encrypted in backend vault</p>
          </div>

          <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>Encryption Status</span>
              <Lock className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-cyan-400">
              Zero Plaintext
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Direct server-side dispatch without client exposure</p>
          </div>
        </div>

        {/* Unified 3-Engine Diagnostic Matrix & Visual Preview Card */}
        {(imageTestResult || allEnginesResult) && (
          <div
            data-testid="diagnostic-matrix-card"
            className="p-5 bg-slate-900 border border-cyan-500/30 rounded-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-2">
                <Activity className="w-4 h-4" /> Unified 3-Engine Diagnostic Matrix
              </h2>
              {allEnginesResult && (
                <span className="text-[10px] font-mono text-slate-400">
                  Checked: {new Date(allEnginesResult.checkedAt).toLocaleTimeString()}
                </span>
              )}
            </div>

            {allEnginesResult && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                  <div className="text-slate-400 text-[10px]">TEXT / SCREENPLAY LLM</div>
                  <div className="font-bold text-slate-100">{allEnginesResult.text.status}</div>
                  <div className="text-cyan-400 text-[11px]">{allEnginesResult.text.provider} • {allEnginesResult.text.model}</div>
                  <div className="text-slate-400 text-[10px]">{allEnginesResult.text.latencyMs}ms</div>
                </div>
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                  <div className="text-slate-400 text-[10px]">IMAGE WATERFALL (4-TIER)</div>
                  <div className="font-bold text-slate-100">{allEnginesResult.image.status}</div>
                  <div className="text-emerald-400 text-[11px]">{allEnginesResult.image.provider} • {allEnginesResult.image.model}</div>
                  <div className="text-slate-400 text-[10px]">
                    {allEnginesResult.image.latencyMs}ms{allEnginesResult.image.seedUsed ? ` • Seed #${allEnginesResult.image.seedUsed}` : ''}
                  </div>
                </div>
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                  <div className="text-slate-400 text-[10px]">VOICE / TTS CASTING</div>
                  <div className="font-bold text-slate-100">{allEnginesResult.tts.status}</div>
                  <div className="text-violet-400 text-[11px]">{allEnginesResult.tts.provider} • {allEnginesResult.tts.voicesAvailable} Voices</div>
                  <div className="text-slate-400 text-[10px]">{allEnginesResult.tts.latencyMs}ms</div>
                </div>
              </div>
            )}

            {(imageTestResult?.previewDataUrl || allEnginesResult?.image?.previewUrl) && (
              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-800">
                <img
                  data-testid="diagnostic-preview-img"
                  src={imageTestResult?.previewDataUrl || allEnginesResult?.image?.previewUrl}
                  alt="Diagnostic Preview"
                  className="w-48 h-28 object-cover rounded-xl border border-slate-700 bg-black"
                />
                {imageTestResult && (
                  <div className="text-xs font-mono space-y-1">
                    <div className="text-emerald-300 font-bold">
                      4-Tier Image Probe: {imageTestResult.providerUsed} ({imageTestResult.modelUsed})
                    </div>
                    <div className="text-slate-400">
                      Seed #{imageTestResult.seedUsed} • Latency: {imageTestResult.latencyMs}ms {imageTestResult.isFallback ? '• Fallback Tier' : '• Primary Tier'}
                    </div>
                  </div>
                )}
              </div>
            )}
            {Object.keys(autoHealedByCred).length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800" data-testid="diagnostic-auto-healed-list">
                {Object.entries(autoHealedByCred).map(([cId, h]) => (
                  <span
                    key={cId}
                    className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2.5 py-1 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-500/40"
                  >
                    ⚡ Auto-Healed: {h.fromModel} → {h.toModel} (Saved to Vault)
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Credentials List */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
          <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/40">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Active Provider Credentials ({credentials.length})
            </h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                data-testid="auto-heal-all-btn"
                disabled={isAutoHealingAll || credentials.length === 0}
                onClick={handleAutoHealAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-xs font-semibold rounded-lg disabled:opacity-40 transition-colors cursor-pointer"
              >
                {isAutoHealingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                <span>{isAutoHealingAll ? 'Auto-Healing Vault...' : '⚡ Auto-Heal & Sync All'}</span>
              </button>
              <span className="text-[11px] text-slate-500 font-mono">Real-time balance synchronization</span>
            </div>
          </div>

          <div className="divide-y divide-slate-800">
            {isLoading ? (
              <div className="py-20 text-center text-slate-500 text-xs flex flex-col items-center gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-cyan-500" />
                Querying secure vault...
              </div>
            ) : credentials.length === 0 ? (
              <div className="py-16 text-center text-slate-500 text-xs">
                No provider keys stored. Click "Add Provider Key" to enable AI generation.
              </div>
            ) : (
              credentials.map((cred) => {
                const fb = credFeedback[cred.id];
                return (
                <div key={cred.id} className="p-5 space-y-3" data-testid={`credential-card-${cred.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center font-bold text-xs text-amber-400">
                        {cred.provider.substring(0, 3)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-slate-100">{cred.label}</span>
                          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-800 text-cyan-400">
                            {cred.provider}
                          </span>
                          {cred.lastVerifiedAt && cred.isActive && (
                            <span
                              data-testid="credential-verified-badge"
                              className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-400 border border-emerald-500/30"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Verified ✓{cred.lastVerifiedModel ? ` • ${cred.lastVerifiedModel}` : ''}
                            </span>
                          )}
                          {autoHealedByCred[cred.id] && (
                            <span
                              data-testid={`auto-healed-badge-${cred.id}`}
                              className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-950/90 text-emerald-300 border border-emerald-400/50"
                            >
                              ⚡ Auto-Healed: {autoHealedByCred[cred.id].fromModel} → {autoHealedByCred[cred.id].toModel} (Saved to Vault)
                            </span>
                          )}
                          {!cred.isActive && (
                            <span
                              data-testid="credential-failed-badge"
                              className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-rose-950/80 text-rose-400 border border-rose-500/30"
                            >
                              <XCircle className="w-3 h-3" /> Unverified / Failed
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-400 mt-1 font-mono flex-wrap">
                          <span>Hint: {cred.maskedKeyHint}</span>
                          <span>•</span>
                          <span>Spend: ${Number(cred.currentSpendUsd).toFixed(3)}</span>
                          {cred.monthlyBudgetUsd && (
                            <>
                              <span>•</span>
                              <span>Cap: ${Number(cred.monthlyBudgetUsd).toFixed(2)}/mo</span>
                            </>
                          )}
                          {cred.liveRemainingBalanceUsd !== null && cred.liveRemainingBalanceUsd !== undefined && (
                            <>
                              <span>•</span>
                              <span className="text-emerald-400">
                                Bal: ${Number(cred.liveRemainingBalanceUsd).toFixed(2)}
                              </span>
                            </>
                          )}
                          {(cred.defaultModel || cred.endpointUrl) && (
                            <>
                              <span>•</span>
                              <span className="text-cyan-300/80">
                                {cred.defaultModel || 'auto-discover'}
                                {cred.endpointUrl ? ` @ ${formatDisplayUrl(cred.endpointUrl)}` : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleVerify(cred.id)}
                        disabled={verifyingId === cred.id}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-lg text-xs font-medium transition-colors"
                      >
                        {verifyingId === cred.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        <span>Verify</span>
                      </button>

                      <button
                        onClick={() => handleProbe(cred)}
                        disabled={probingId === cred.id}
                        data-testid={`probe-cred-${cred.id}`}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-lg text-xs font-medium transition-colors"
                      >
                        {probingId === cred.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Activity className="w-3.5 h-3.5 text-violet-400" />
                        )}
                        <span>Probe</span>
                      </button>

                      <button
                        onClick={() => handleSyncBalance(cred.id)}
                        disabled={syncingId === cred.id}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-lg text-xs font-medium transition-colors"
                      >
                        {syncingId === cred.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
                        )}
                        <span>Sync Balance</span>
                      </button>

                      <button
                        onClick={() => openEditModal(cred)}
                        data-testid={`edit-cred-${cred.id}`}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-lg text-xs font-medium transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 text-amber-400" />
                        <span>Edit</span>
                      </button>

                      <button
                        onClick={() => handleDelete(cred.id)}
                        className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors rounded-lg hover:bg-slate-800"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {fb && (
                    <div
                      data-testid="credential-feedback-panel"
                      className={`p-3 rounded-lg border text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto ${
                        fb.type === 'success'
                          ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                          : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                      }`}
                    >
                      {fb.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      )}
                      <div className="whitespace-pre-wrap">{fb.message}</div>
                    </div>
                  )}
                </div>
                );
              })
            )}
          </div>
        </div>
      </main>

      {/* Add Credential Modal */}
      {showAddForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-100 pb-3 border-b border-slate-800">
              Store Encrypted Provider Key in Vault
            </h3>
            <form onSubmit={handleSaveCredential} className="space-y-4 text-xs">
              {formError && (
                <div
                  data-testid="credential-form-error"
                  className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-200 flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="whitespace-pre-wrap">{formError}</div>
                </div>
              )}
              <div>
                <label className="block text-slate-300 mb-1">AI Provider</label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as ProviderType)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                >
                  {Object.values(ProviderType).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Key Label</label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Studio Runway Primary"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">API Key / Token</label>
                <input
                  type="password"
                  required
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-... or token"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">
                  Base URL {provider === ProviderType.CUSTOM_COMPATIBLE ? '(Required for Custom)' : '(Optional Override)'}
                </label>
                <input
                  type="url"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="https://openrouter.ai/api/v1 or http://localhost:11434/v1"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Default Model ID (Optional — auto-discovers if blank)</label>
                <input
                  type="text"
                  value={defaultModel}
                  onChange={(e) => setDefaultModel(e.target.value)}
                  placeholder="e.g. gemini-2.5-flash, gpt-4o, llama3.3"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Monthly Budget Cap ($)</label>
                <input
                  type="number"
                  step="5.00"
                  value={monthlyBudget}
                  onChange={(e) => setMonthlyBudget(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-4 py-2 text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !apiKey.trim()}
                  className="px-5 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-bold rounded-lg disabled:opacity-50"
                >
                  {isSaving ? 'Encrypting...' : 'Encrypt & Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Credential Modal */}
      {editingCred && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-100 mb-1">Edit Provider Credential</h3>
            <p className="text-xs text-slate-400 mb-4">
              {editingCred.provider} ({editingCred.maskedKeyHint}) — Leave API Key blank to keep existing encrypted key.
            </p>

            <form onSubmit={handleUpdateCredential} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Label</label>
                <input
                  type="text"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Base / Endpoint URL</label>
                <input
                  type="text"
                  value={editEndpointUrl}
                  onChange={(e) => setEditEndpointUrl(e.target.value)}
                  placeholder="https://router.huggingface.co/hf-inference/models/..."
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 mb-1">Default Model ID</label>
                  <input
                    type="text"
                    value={editDefaultModel}
                    onChange={(e) => setEditDefaultModel(e.target.value)}
                    placeholder="black-forest-labs/FLUX.1-schnell"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">Priority (Higher = First)</label>
                  <input
                    type="number"
                    value={editPriority}
                    onChange={(e) => setEditPriority(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Monthly Budget Cap ($)</label>
                <input
                  type="number"
                  step="5.00"
                  value={editMonthlyBudget}
                  onChange={(e) => setEditMonthlyBudget(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Rotate API Key (Optional)</label>
                <input
                  type="password"
                  value={editApiKey}
                  onChange={(e) => setEditApiKey(e.target.value)}
                  placeholder="Leave blank to keep existing key"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCred(null)}
                  className="px-4 py-2 text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="px-5 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-bold rounded-lg disabled:opacity-50"
                >
                  {isUpdating ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
