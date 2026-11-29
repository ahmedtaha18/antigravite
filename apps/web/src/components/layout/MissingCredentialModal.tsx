import React, { useState } from 'react';
import { useStudio } from '../../context/StudioContext';
import { ProviderType } from '../../types';
import { api } from '../../lib/api';
import { KeyRound, ShieldCheck, X, Loader2, AlertTriangle } from 'lucide-react';

export const MissingCredentialModal: React.FC = () => {
  const { missingCredentialProvider, setMissingCredentialProvider, addToast } = useStudio();
  const [apiKey, setApiKey] = useState('');
  const [label, setLabel] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!missingCredentialProvider) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;

    setIsSaving(true);
    setErrorMsg(null);
    let createdId: string | null = null;
    try {
      const created = await api.createCredential({
        provider: missingCredentialProvider,
        label: label.trim() || `${missingCredentialProvider} Primary Key`,
        apiKey: apiKey.trim(),
        endpointUrl: endpointUrl.trim() || undefined,
        defaultModel: defaultModel.trim() || undefined,
      });
      createdId = created.id;

      const verifyRes = await api.verifyCredential(created.id);
      if (!verifyRes.valid && !verifyRes.verified) {
        // Do not keep an unverified invalid key silently in the vault
        await api.deleteCredential(created.id).catch(() => {});
        const reason = verifyRes.error || verifyRes.message || 'Live provider verification rejected this key.';
        setErrorMsg(reason);
        addToast(`Verification failed: ${reason}`, 'error');
        return;
      }

      addToast(
        verifyRes.message || `${missingCredentialProvider} API Key saved and verified with live provider.`,
        'success',
      );
      setMissingCredentialProvider(null);
      setApiKey('');
      setLabel('');
      setErrorMsg(null);
    } catch (err: any) {
      if (createdId) {
        await api.deleteCredential(createdId).catch(() => {});
      }
      const reason = err?.message || String(err);
      setErrorMsg(reason);
      addToast(`Failed to verify credential: ${reason}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150">
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Configure AI Provider Key</h3>
              <p className="text-xs text-slate-400">
                Action requires <span className="font-mono text-amber-400 font-semibold">{missingCredentialProvider}</span>
              </p>
            </div>
          </div>
          <button
            onClick={() => setMissingCredentialProvider(null)}
            className="text-slate-400 hover:text-slate-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            Your key is encrypted client-to-vault with <strong className="text-slate-100">AES-256-GCM</strong> and verified live against the provider before activation.
          </p>

          {errorMsg && (
            <div
              data-testid="missing-credential-error"
              className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
            >
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="whitespace-pre-wrap">{errorMsg}</div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              API Key or Secret Token
            </label>
            <input
              type="password"
              required
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-... or api key token"
              className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Key Label (Optional)
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Production Vault Key"
              className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Base URL (Optional)
              </label>
              <input
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 bg-slate-950/80 border border-slate-700/80 rounded-lg text-xs text-slate-100 placeholder-slate-500 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Model ID (Optional)
              </label>
              <input
                type="text"
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value)}
                placeholder="auto-discover"
                className="w-full px-3 py-2 bg-slate-950/80 border border-slate-700/80 rounded-lg text-xs text-slate-100 placeholder-slate-500 font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setMissingCredentialProvider(null)}
              className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !apiKey.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold rounded-lg shadow-lg shadow-cyan-500/20 disabled:opacity-50 transition-all"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              Save & Activate Key
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
