import React, { useState, useEffect } from 'react';
import { useStudio } from '../../context/StudioContext';
import { ProjectFinOpsUsage, ProjectMember, ProjectVersion, UserRole } from '../../types';
import { api } from '../../lib/api';
import {
  DollarSign,
  Users,
  Bookmark,
  RotateCcw,
  Plus,
  Trash2,
  Shield,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  TrendingUp,
} from 'lucide-react';

export const FinOpsView: React.FC = () => {
  const { project, addToast, isSnapshotModalOpen, setSnapshotModalOpen, refreshProject } = useStudio();
  const [activeTab, setActiveTabState] = useState<'finops' | 'team' | 'versions'>(() => {
    const saved = localStorage.getItem('cinecraft_finops_tab');
    return saved === 'team' || saved === 'versions' ? saved : 'finops';
  });
  const setActiveTab = (tab: 'finops' | 'team' | 'versions') => {
    setActiveTabState(tab);
    localStorage.setItem('cinecraft_finops_tab', tab);
  };
  const [usage, setUsage] = useState<ProjectFinOpsUsage | null>(null);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Invite member form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>(UserRole.EDITOR);
  const [isInviting, setIsInviting] = useState(false);

  // Budget Cap editor
  const [budgetCapInput, setBudgetCapInput] = useState<string>('');
  const [isSavingBudget, setIsSavingBudget] = useState(false);
  const [finopsError, setFinopsError] = useState<string>('');

  useEffect(() => {
    if (project?.id && !isSnapshotModalOpen) {
      loadData();
    }
  }, [project?.id, project?.updatedAt, activeTab, isSnapshotModalOpen]);

  const loadData = async () => {
    if (!project?.id) return;
    setIsLoading(true);
    try {
      if (activeTab === 'finops') {
        const u = await api.getProjectFinOpsUsage(project.id);
        setUsage(u);
        setBudgetCapInput(String(u.budget?.budgetCapUSD ?? project.budgetCapUSD ?? 10));
      } else if (activeTab === 'team') {
        const m = await api.listProjectMembers(project.id);
        setMembers(m);
      } else if (activeTab === 'versions') {
        const v = await api.listProjectVersions(project.id);
        setVersions(v);
      }
    } catch (err: any) {
      console.error('Failed to load finops/team data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || !project) return;
    setIsInviting(true);
    try {
      await api.addProjectMember(project.id, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      addToast(`Collaborator ${inviteEmail} invited as ${inviteRole}.`, 'success');
      setInviteEmail('');
      await loadData();
    } catch (err: any) {
      addToast(`Invite failed: ${err.message}`, 'error');
    } finally {
      setIsInviting(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!project) return;
    try {
      await api.removeProjectMember(project.id, userId);
      addToast('Collaborator removed.', 'info');
      await loadData();
    } catch (err: any) {
      addToast(`Failed: ${err.message}`, 'error');
    }
  };

  const handleRestoreVersion = async (versionId: string, tag: string) => {
    if (!project) return;
    if (!confirm(`Restore project state to snapshot "${tag}"? Current uncommitted changes will be replaced.`)) return;

    try {
      await api.restoreProjectVersion(project.id, versionId);
      addToast(`Project successfully rolled back to "${tag}"!`, 'success');
      await refreshProject();
      await loadData();
    } catch (err: any) {
      addToast(`Restore failed: ${err.message}`, 'error');
    }
  };

  const handleSaveBudgetCap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setFinopsError('');
    const parsed = parseFloat(budgetCapInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setFinopsError('Validation error: Budget Cap must be a non-negative USD number.');
      return;
    }
    setIsSavingBudget(true);
    try {
      await api.updateProject(project.id, { budgetCapUSD: parsed });
      await refreshProject();
      await loadData();
      addToast(`Project Budget Cap updated to $${parsed.toFixed(2)} USD.`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to update budget cap';
      setFinopsError(msg);
      addToast(msg, 'error');
    } finally {
      setIsSavingBudget(false);
    }
  };

  const budget = usage?.budget || {
    budgetCapUSD: Number(project?.budgetCapUSD) || 25,
    currentSpendUSD: Number(project?.currentSpendUSD) || 0,
    remainingUSD: 25,
    utilizationPercent: 0,
    alertStatus: 'NORMAL',
  };

  return (
    <div className="flex-1 flex flex-col bg-[#07090f] overflow-hidden">
      {/* Tab Navigation */}
      <div className="px-8 py-4 border-b border-slate-800 bg-slate-950/40 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            data-testid="finops-tab-finops"
            onClick={() => setActiveTab('finops')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
              activeTab === 'finops'
                ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <DollarSign className="w-4 h-4" />
            FinOps Spend Analytics
          </button>
          <button
            data-testid="finops-tab-team"
            onClick={() => setActiveTab('team')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
              activeTab === 'team'
                ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-4 h-4" />
            Team Collaborators & RBAC
          </button>
          <button
            data-testid="finops-tab-versions"
            onClick={() => setActiveTab('versions')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
              activeTab === 'versions'
                ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            Milestone Snapshot History
          </button>
        </div>

        {activeTab === 'versions' && (
          <button
            data-testid="freeze-snapshot-btn"
            onClick={() => setSnapshotModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> Freeze Snapshot
          </button>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-8">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 text-xs gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
            Loading project metadata...
          </div>
        ) : activeTab === 'finops' ? (
          <div className="space-y-8 max-w-5xl">
            {/* Top Stat Meters */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
              <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                  <span>Current AI Spend</span>
                  <DollarSign className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-slate-100">
                  ${budget.currentSpendUSD.toFixed(3)}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Deducted from active project budget</p>
              </div>

              <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                  <span>Project Budget Cap</span>
                  <TrendingUp className="w-4 h-4 text-cyan-400" />
                </div>
                <div data-testid="budget-cap-display" className="text-2xl font-bold font-mono text-cyan-400">
                  ${budget.budgetCapUSD.toFixed(2)}
                </div>
                <form noValidate onSubmit={handleSaveBudgetCap} className="mt-2 flex items-center gap-1.5">
                  <input
                    data-testid="budget-cap-input"
                    type="number"
                    step="0.5"
                    min="0"
                    value={budgetCapInput}
                    onChange={(e) => setBudgetCapInput(e.target.value)}
                    className="w-24 px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
                  />
                  <button
                    data-testid="save-budget-cap-btn"
                    type="submit"
                    disabled={isSavingBudget}
                    className="px-2.5 py-1 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11px] font-bold rounded-lg disabled:opacity-50"
                  >
                    {isSavingBudget ? 'Saving...' : 'Save Cap'}
                  </button>
                </form>
                {finopsError && (
                  <p data-testid="finops-error-banner" className="mt-1.5 text-[11px] text-rose-400 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                    {finopsError}
                  </p>
                )}
              </div>

              <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                  <span>FinOps Budget Status</span>
                  {budget.alertStatus === 'NORMAL' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  )}
                </div>
                <div
                  className={`text-2xl font-bold font-mono ${
                    budget.alertStatus === 'NORMAL' ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {budget.alertStatus}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {(budget.utilizationPercent || 0).toFixed(1)}% Budget Utilized
                </p>
              </div>
            </div>

            {/* Provider and Stem Breakdowns */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-4">
                  Spend by AI Model Provider
                </h3>
                <div className="space-y-3 text-xs font-mono">
                  {Object.entries(usage?.breakdowns?.byProvider || {}).length === 0 ? (
                    <p className="text-slate-500 text-center py-6">No provider spend recorded yet.</p>
                  ) : (
                    Object.entries(usage?.breakdowns?.byProvider || {}).map(([prov, amt]) => (
                      <div key={prov} className="flex items-center justify-between p-2.5 bg-slate-950 rounded-xl">
                        <span className="text-slate-300">{prov}</span>
                        <span className="text-cyan-400 font-bold">${Number(amt).toFixed(3)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-4">
                  Spend by Media Stem Category
                </h3>
                <div className="space-y-3 text-xs font-mono">
                  {Object.entries(usage?.breakdowns?.byStemCategory || {}).length === 0 ? (
                    <p className="text-slate-500 text-center py-6">No stem category spend recorded.</p>
                  ) : (
                    Object.entries(usage?.breakdowns?.byStemCategory || {}).map(([stem, amt]) => (
                      <div key={stem} className="flex items-center justify-between p-2.5 bg-slate-950 rounded-xl">
                        <span className="text-slate-300">{stem}</span>
                        <span className="text-violet-400 font-bold">${Number(amt).toFixed(3)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Recent Ledger Logs */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-4">
                Recent FinOps Cost Ledgers
              </h3>
              <div className="divide-y divide-slate-800 text-xs font-mono">
                {(!usage?.recentLogs || usage.recentLogs.length === 0) ? (
                  <p className="text-slate-500 text-center py-6">No recent cost ledgers.</p>
                ) : (
                  usage.recentLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="text-cyan-400 font-semibold">{log.providerName}</span>
                        <span className="text-slate-400">{log.operation}</span>
                        <span className="text-[10px] text-slate-500 px-1.5 py-0.5 bg-slate-800 rounded">
                          {log.stemCategory}
                        </span>
                      </div>
                      <span className="font-bold text-emerald-400">${Number(log.totalCostUSD).toFixed(4)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : activeTab === 'team' ? (
          <div className="max-w-4xl space-y-6">
            {/* Invite Collaborator Form */}
            <form onSubmit={handleInviteMember} className="p-5 bg-slate-900 border border-slate-800 rounded-2xl flex flex-wrap items-center gap-3">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="editor@studio.com"
                className="flex-1 min-w-[200px] px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder-slate-500"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100"
              >
                <option value={UserRole.EDITOR}>Editor (Full Edit Access)</option>
                <option value={UserRole.VIEWER}>Viewer (Read-Only Reviewer)</option>
                <option value={UserRole.DIRECTOR}>Director (Admin)</option>
              </select>
              <button
                type="submit"
                disabled={isInviting || !inviteEmail.trim()}
                className="px-5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl disabled:opacity-50 transition-colors"
              >
                {isInviting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Add Collaborator'}
              </button>
            </form>

            {/* Members List */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl divide-y divide-slate-800 overflow-hidden text-xs">
              {members.length === 0 ? (
                <div className="p-8 text-center text-slate-500">No external collaborators added yet.</div>
              ) : (
                members.map((member) => (
                  <div key={member.id} className="p-4 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-200">{member.user?.fullName || 'Collaborator'}</p>
                      <p className="text-[11px] text-slate-400 font-mono">{member.user?.email}</p>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-cyan-400">
                        {member.role}
                      </span>
                      {member.role !== UserRole.DIRECTOR && (
                        <button
                          onClick={() => handleRemoveMember(member.userId)}
                          className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          /* Milestone Snapshots Tab */
          <div className="max-w-4xl space-y-4">
            {versions.length === 0 ? (
              <div className="py-20 text-center border-2 border-dashed border-slate-800 rounded-3xl bg-slate-950/30 p-12">
                <Bookmark className="w-12 h-12 text-slate-600 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-slate-200">No Milestone Snapshots</h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 mb-4 leading-relaxed">
                  Freeze an immutable snapshot milestone of all scenes, shots, timeline tracks, and prompts.
                </p>
                <button
                  onClick={() => setSnapshotModalOpen(true)}
                  className="px-4 py-2 bg-cyan-500 text-slate-950 font-bold rounded-xl text-xs"
                >
                  Create First Snapshot
                </button>
              </div>
            ) : (
              versions.map((ver) => (
                <div
                  key={ver.id}
                  className="p-5 bg-slate-900 border border-slate-800 rounded-2xl flex items-center justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-mono text-sm font-bold text-cyan-400">{ver.versionTag}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {new Date(ver.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {ver.description && (
                      <p className="text-xs text-slate-300 leading-relaxed">{ver.description}</p>
                    )}
                  </div>

                  <button
                    onClick={() => handleRestoreVersion(ver.id, ver.versionTag)}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-cyan-400 rounded-xl text-xs font-semibold transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore Snapshot
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
