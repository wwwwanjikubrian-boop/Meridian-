import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  Globe,
  Lock,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { AdminUserSummary, useAuth } from '../contexts/AuthContext';
import {
  TelegramDiscoveredChat,
  TelegramPublicStatus,
  TelegramTargetConfig,
  TelegramTargetDiagnostic,
  binanceApi,
} from '../services/binanceClient';
import { TradingStore } from '../store/useTradingStore';
import {
  AdminNotificationSeverity,
  CommGroup,
  CommGroupMember,
  CommGroupMessage,
  GroupVisibility,
  SupportCategory,
  SupportMessage,
  SupportThread,
} from '../types/account';
import { ModuleId } from '../types/trading';

export type CommsTabId = 'support' | 'groups' | 'notifications' | 'telegram';

interface CommunicationsHubProps {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  onOpenAuthModal: () => void;
  onOpenUnlockModal: () => void;
  initialTab?: CommsTabId;
}

const SUPPORT_CATEGORIES: Array<{ id: SupportCategory; label: string }> = [
  { id: 'GENERAL', label: 'General Question' },
  { id: 'BINANCE_SYNC', label: 'Binance Account & Sync' },
  { id: 'AUTOPILOT', label: '24/7 Autopilot & Signals' },
  { id: 'P2P_MPESA', label: 'P2P M-Pesa & Escrow' },
  { id: 'BILLING', label: 'Subscription & Billing' },
  { id: 'SECURITY', label: 'Security & Permissions' },
];

const SEVERITY_STYLES: Record<string, string> = {
  LOW: 'border-white/[0.12] text-[#9DA7B5] bg-white/[0.04]',
  MEDIUM: 'border-[#F0B90B]/40 text-[#FCD34D] bg-[#F0B90B]/10',
  HIGH: 'border-[#FB923C]/50 text-[#FDBA74] bg-[#FB923C]/12',
  CRITICAL: 'border-[#F6465D]/60 text-[#FDA4AF] bg-[#F6465D]/15',
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  AI_ACTIVE: {
    label: 'AI ACTIVE',
    cls: 'border-[#38BDF8]/40 text-[#7DD3FC] bg-[#38BDF8]/10',
  },
  ESCALATED_ADMIN: {
    label: 'HUMAN ADMIN',
    cls: 'border-[#F6465D]/50 text-[#FDA4AF] bg-[#F6465D]/15',
  },
  RESOLVED: {
    label: 'RESOLVED',
    cls: 'border-[#0ECB81]/40 text-[#6EE7B7] bg-[#0ECB81]/10',
  },
};

function fmtTime(ms: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CommunicationsHub: React.FC<CommunicationsHubProps> = ({
  store,
  onJumpToModule,
  onOpenAuthModal,
  onOpenUnlockModal,
  initialTab = 'support',
}) => {
  const auth = useAuth();
  const [tab, setTab] = useState<CommsTabId>(initialTab);

  // =========================================================================
  // TAB 1: Client <-> Admin Live Support (AI First -> Human Admin Escalation)
  // =========================================================================
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<SupportMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [supportDraft, setSupportDraft] = useState('');
  const [supportCategory, setSupportCategory] = useState<SupportCategory>('GENERAL');
  const [sendingSupport, setSendingSupport] = useState(false);
  const [adminReplyDraft, setAdminReplyDraft] = useState('');
  const [threadStatusFilter, setThreadStatusFilter] = useState<'ALL' | 'ESCALATED_ADMIN' | 'AI_ACTIVE' | 'RESOLVED'>('ALL');

  // Guest AI-only triage preview when signed out
  const [guestTranscript, setGuestTranscript] = useState<
    Array<{ id: string; role: 'CLIENT' | 'AI'; text: string; escalated?: boolean; ts: number }>
  >([]);

  const filteredThreads = useMemo(() => {
    if (threadStatusFilter === 'ALL') return auth.supportThreads;
    return auth.supportThreads.filter((t) => t.status === threadStatusFilter);
  }, [auth.supportThreads, threadStatusFilter]);

  const activeThread: SupportThread | null = useMemo(
    () => auth.supportThreads.find((t) => t.threadId === selectedThreadId) ?? null,
    [auth.supportThreads, selectedThreadId]
  );

  const openThread = useCallback(
    async (thr: SupportThread) => {
      setSelectedThreadId(thr.threadId);
      setLoadingMessages(true);
      const msgs = await auth.loadThreadMessages(thr.threadId, thr.uid);
      setThreadMessages(msgs);
      setLoadingMessages(false);
    },
    [auth]
  );

  useEffect(() => {
    if (!selectedThreadId && auth.supportThreads.length > 0) {
      const firstEscalated = auth.isAdmin
        ? auth.supportThreads.find((t) => t.status === 'ESCALATED_ADMIN') ?? auth.supportThreads[0]
        : auth.supportThreads[0];
      if (firstEscalated) {
        void openThread(firstEscalated);
      }
    }
  }, [auth.supportThreads, auth.isAdmin, selectedThreadId, openThread]);

  const handleSendClientSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = supportDraft.trim();
    if (!msg || sendingSupport) return;
    setSendingSupport(true);
    try {
      if (!auth.user) {
        const triageRes = await binanceApi.supportTriage({
          message: msg,
          category: supportCategory,
          history: guestTranscript.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          context: {
            module: 'comms',
            tradingMode: store.tradingMode,
            binanceEnv: store.binanceEnv,
          },
        });
        if (!triageRes.ok) {
          throw new Error(triageRes.error || 'Unable to reach Support AI.');
        }
        const triage = triageRes.data;
        setGuestTranscript((prev) => [
          ...prev,
          { id: `gc_${Date.now()}`, role: 'CLIENT', text: msg, ts: Date.now() },
          {
            id: `ga_${Date.now() + 1}`,
            role: 'AI',
            text: triage.reply,
            escalated: triage.shouldEscalateToHuman,
            ts: Date.now(),
          },
        ]);
        setSupportDraft('');
        return;
      }

      const res = await auth.sendSupportMessage({
        threadId: activeThread?.uid === auth.user.uid ? activeThread.threadId : undefined,
        message: msg,
        category: supportCategory,
        context: {
          module: 'comms',
          tradingMode: store.tradingMode,
          binanceEnv: store.binanceEnv,
        },
      });
      if (res) {
        setSelectedThreadId(res.threadId);
        setThreadMessages(res.messages);
        setSupportDraft('');
      }
    } finally {
      setSendingSupport(false);
    }
  };

  const handleAdminReply = async (resolveAfter: boolean) => {
    if (!activeThread || !adminReplyDraft.trim() || sendingSupport) return;
    setSendingSupport(true);
    try {
      const ok = await auth.sendAdminSupportReply(
        activeThread.threadId,
        activeThread.uid,
        adminReplyDraft,
        resolveAfter
      );
      if (ok) {
        setAdminReplyDraft('');
        const msgs = await auth.loadThreadMessages(activeThread.threadId, activeThread.uid);
        setThreadMessages(msgs);
      }
    } finally {
      setSendingSupport(false);
    }
  };

  // =========================================================================
  // TAB 2: Admin -> Client Notification Channels
  // =========================================================================
  const [notifFilter, setNotifFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [adminUsers, setAdminUsers] = useState<AdminUserSummary[]>([]);
  const [notifTargetUid, setNotifTargetUid] = useState('ALL');
  const [notifSeverity, setNotifSeverity] = useState<AdminNotificationSeverity>('info');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifModule, setNotifModule] = useState('');
  const [sendingNotif, setSendingNotif] = useState(false);

  useEffect(() => {
    if ((tab === 'notifications' || tab === 'groups') && auth.isAdmin && adminUsers.length === 0) {
      void auth.adminLoadUsers().then(setAdminUsers);
    }
  }, [tab, auth, adminUsers.length]);

  // =========================================================================
  // TAB 2B: Live Client + Admin + AI Communication Groups
  // =========================================================================
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupMessages, setGroupMessages] = useState<CommGroupMessage[]>([]);
  const [groupMembers, setGroupMembers] = useState<CommGroupMember[]>([]);
  const [loadingGroupRoom, setLoadingGroupRoom] = useState(false);
  const [groupDraft, setGroupDraft] = useState('');
  const [groupAskAi, setGroupAskAi] = useState(false);
  const [sendingGroupMsg, setSendingGroupMsg] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showMemberDrawer, setShowMemberDrawer] = useState(false);

  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupVis, setNewGroupVis] = useState<GroupVisibility>('PUBLIC');
  const [newGroupAi, setNewGroupAi] = useState(true);
  const [inviteUid, setInviteUid] = useState('');

  const activeGroup: CommGroup | null = useMemo(
    () => auth.commGroups.find((g) => g.groupId === selectedGroupId) ?? null,
    [auth.commGroups, selectedGroupId]
  );

  const isMemberOfActiveGroup = useMemo(
    () => (activeGroup ? auth.myGroupIds.includes(activeGroup.groupId) : false),
    [activeGroup, auth.myGroupIds]
  );

  const openGroupRoom = useCallback(
    async (grp: CommGroup) => {
      setSelectedGroupId(grp.groupId);
      setLoadingGroupRoom(true);
      try {
        const [msgs, members] = await Promise.all([
          auth.loadGroupMessages(grp.groupId),
          auth.isAdmin || auth.myGroupIds.includes(grp.groupId)
            ? auth.loadGroupMembers(grp.groupId)
            : Promise.resolve([]),
        ]);
        setGroupMessages(msgs);
        setGroupMembers(members);
      } finally {
        setLoadingGroupRoom(false);
      }
    },
    [auth]
  );

  useEffect(() => {
    if (tab === 'groups' && !selectedGroupId && auth.commGroups.length > 0) {
      void openGroupRoom(auth.commGroups[0]);
    }
  }, [tab, selectedGroupId, auth.commGroups, openGroupRoom]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const created = await auth.createCommGroup({
      name: newGroupName,
      description: newGroupDesc,
      visibility: newGroupVis,
      aiEnabled: newGroupAi,
    });
    if (created) {
      setNewGroupName('');
      setNewGroupDesc('');
      setShowCreateGroup(false);
      await openGroupRoom(created);
    }
  };

  const handleSendGroupMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || !groupDraft.trim() || sendingGroupMsg) return;
    setSendingGroupMsg(true);
    try {
      const updated = await auth.sendCommGroupMessage({
        groupId: activeGroup.groupId,
        message: groupDraft,
        askAi: groupAskAi,
        context: {
          module: 'comms',
          tradingMode: store.tradingMode,
          binanceEnv: store.binanceEnv,
        },
      });
      if (updated) {
        setGroupMessages(updated);
        setGroupDraft('');
        setGroupAskAi(false);
        const members = await auth.loadGroupMembers(activeGroup.groupId);
        setGroupMembers(members);
      }
    } finally {
      setSendingGroupMsg(false);
    }
  };

  const handleAddInviteMember = async () => {
    if (!activeGroup || !inviteUid) return;
    const found = adminUsers.find((u) => u.profile.uid === inviteUid);
    if (!found) return;
    const ok = await auth.addMemberToCommGroup(
      activeGroup.groupId,
      found.profile.uid,
      found.profile.displayName
    );
    if (ok) {
      setInviteUid('');
      const members = await auth.loadGroupMembers(activeGroup.groupId);
      setGroupMembers(members);
    }
  };

  const visibleNotifications = useMemo(() => {
    if (notifFilter === 'UNREAD') {
      return auth.notifications.filter((n) => !auth.readNotificationIds.includes(n.id));
    }
    return auth.notifications;
  }, [auth.notifications, auth.readNotificationIds, notifFilter]);

  const handlePublishNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifTitle.trim() || !notifBody.trim() || sendingNotif) return;
    setSendingNotif(true);
    try {
      const ok = await auth.createAdminNotification({
        title: notifTitle,
        body: notifBody,
        severity: notifSeverity,
        targetUid: notifTargetUid,
        actionModule: notifModule,
      });
      if (ok) {
        setNotifTitle('');
        setNotifBody('');
        setNotifModule('');
      }
    } finally {
      setSendingNotif(false);
    }
  };

  // =========================================================================
  // TAB 3: Dual Telegram Bots (Bot 1 Trade Alerts + Bot 2 AI Assistant)
  // =========================================================================
  const [tgStatus, setTgStatus] = useState<TelegramPublicStatus | null>(null);
  const [tgLoading, setTgLoading] = useState(false);
  const [tgBusyAction, setTgBusyAction] = useState<string | null>(null);
  const [tgFeedback, setTgFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const [bot1TokenInput, setBot1TokenInput] = useState('');
  const [bot2TokenInput, setBot2TokenInput] = useState('');
  const [bot1Enabled, setBot1Enabled] = useState(true);
  const [bot2Enabled, setBot2Enabled] = useState(true);
  const [bot2PollingEnabled, setBot2PollingEnabled] = useState(false);
  const [respondAllChannel, setRespondAllChannel] = useState(false);
  const [respondAllGroup, setRespondAllGroup] = useState(false);
  const [targets, setTargets] = useState<TelegramTargetConfig[]>([]);

  const [newChatId, setNewChatId] = useState('');
  const [newChatLabel, setNewChatLabel] = useState('');
  const [newChatType, setNewChatType] = useState<'CHANNEL' | 'GROUP'>('CHANNEL');
  const [tgDiagnostics, setTgDiagnostics] = useState<{
    bot1Username: string | null;
    bot2Username: string | null;
    discoveredChats: TelegramDiscoveredChat[];
    targetDiagnostics: TelegramTargetDiagnostic[];
  } | null>(null);

  const refreshTelegram = useCallback(async () => {
    setTgLoading(true);
    try {
      const stRes = await binanceApi.getTelegramStatus();
      if (!stRes.ok) {
        throw new Error(stRes.error || 'Unable to fetch Telegram bot status.');
      }
      const st = stRes.data;
      setTgStatus(st);
      setBot1Enabled(st.bot1.enabled);
      setBot2Enabled(st.bot2.enabled);
      setBot2PollingEnabled(st.bot2.pollingEnabled);
      setRespondAllChannel(st.bot2.respondToAllChannelPosts);
      setRespondAllGroup(st.bot2.respondToAllGroupMessages);
      if (st.targets.length > 0 || store.isOperatorUnlocked) {
        setTargets(st.targets);
      }
    } catch (err) {
      setTgFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to fetch Telegram bot status.',
      });
    } finally {
      setTgLoading(false);
    }
  }, [store.isOperatorUnlocked]);

  useEffect(() => {
    if (tab === 'telegram') {
      void refreshTelegram();
    }
  }, [tab, refreshTelegram]);

  const handleSaveTelegram = async (overrideTargets?: TelegramTargetConfig[]) => {
    setTgBusyAction('save');
    setTgFeedback(null);
    try {
      const updatedRes = await binanceApi.saveTelegramConfig({
        bot1Token: bot1TokenInput.trim() || undefined,
        bot2Token: bot2TokenInput.trim() || undefined,
        bot1Enabled,
        bot2Enabled,
        bot2PollingEnabled,
        respondToAllChannelPosts: respondAllChannel,
        respondToAllGroupMessages: respondAllGroup,
        targets: overrideTargets ?? targets,
      });
      if (!updatedRes.ok) {
        throw new Error(updatedRes.error || 'Failed to update Telegram configuration.');
      }
      const updated = updatedRes.data;
      setTgStatus(updated);
      setTargets(updated.targets);
      setBot1TokenInput('');
      setBot2TokenInput('');
      setTgFeedback({
        tone: 'ok',
        text: 'Telegram bot routing & channels saved securely (tokens sealed AES-256-GCM in server memory).',
      });
    } catch (err) {
      setTgFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Failed to update Telegram configuration.',
      });
    } finally {
      setTgBusyAction(null);
    }
  };

  const normalizeChatIdInput = (raw: string): string => {
    const clean = raw.trim();
    if (/^100\d{9,14}$/.test(clean)) {
      return `-${clean}`;
    }
    return clean;
  };

  const handleAddTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const idClean = normalizeChatIdInput(newChatId);
    if (!idClean) return;
    if (targets.some((t) => t.chatId.toLowerCase() === idClean.toLowerCase())) {
      setTgFeedback({
        tone: 'err',
        text: `Chat ID ${idClean} is already registered below.`,
      });
      return;
    }
    const item: TelegramTargetConfig = {
      id: `tg-${Date.now().toString(36)}`,
      chatId: idClean,
      label: newChatLabel.trim() || idClean,
      type: newChatType,
      bot1Enabled: true,
      bot2Enabled: true,
      notifyEntries: true,
      notifyMissedOpportunities: true,
      notifyWinsProfits: true,
      notifyLossesProtections: true,
      addedAt: Date.now(),
    };
    const next = [...targets, item];
    setTargets(next);
    setNewChatId('');
    setNewChatLabel('');
    if (store.isOperatorUnlocked) {
      await handleSaveTelegram(next);
    }
  };

  const handleRemoveTarget = async (id: string) => {
    const next = targets.filter((t) => t.id !== id);
    setTargets(next);
    if (store.isOperatorUnlocked) {
      await handleSaveTelegram(next);
    }
  };

  const handleDiscoverChats = async () => {
    setTgBusyAction('discover');
    setTgFeedback(null);
    try {
      const res = await binanceApi.discoverTelegramChats();
      if (!res.ok) {
        throw new Error(res.error || 'Failed to detect Telegram chats.');
      }
      const data = res.data;
      setTgStatus(data.status);
      setTargets(data.status.targets);
      setTgDiagnostics({
        bot1Username: data.bot1Username,
        bot2Username: data.bot2Username,
        discoveredChats: data.discoveredChats,
        targetDiagnostics: data.targetDiagnostics,
      });
      setTgFeedback({
        tone: 'ok',
        text: `Diagnostics complete: checked ${data.targetDiagnostics.length} target(s) and found ${data.discoveredChats.length} recent Telegram chat(s).`,
      });
    } catch (err) {
      setTgFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Failed to detect Telegram chats.',
      });
    } finally {
      setTgBusyAction(null);
    }
  };

  const handleAddDiscoveredChat = async (chat: TelegramDiscoveredChat) => {
    const idClean = normalizeChatIdInput(chat.chatId);
    if (!idClean || targets.some((t) => t.chatId.toLowerCase() === idClean.toLowerCase())) {
      return;
    }
    const item: TelegramTargetConfig = {
      id: `tg-${Date.now().toString(36)}`,
      chatId: idClean,
      label: chat.title || idClean,
      type: chat.type === 'CHANNEL' ? 'CHANNEL' : 'GROUP',
      bot1Enabled: true,
      bot2Enabled: true,
      notifyEntries: true,
      notifyMissedOpportunities: true,
      notifyWinsProfits: true,
      notifyLossesProtections: true,
      addedAt: Date.now(),
    };
    const next = [...targets, item];
    setTargets(next);
    if (store.isOperatorUnlocked) {
      await handleSaveTelegram(next);
      void handleDiscoverChats();
    }
  };

  const handleTestBot = async (slot: 'bot1' | 'bot2', sendSample = true) => {
    setTgBusyAction(`test-${slot}`);
    setTgFeedback(null);
    try {
      const res = await binanceApi.testTelegramBot(slot, sendSample);
      if (!res.ok) {
        throw new Error(res.error || 'Bot verification failed.');
      }
      const data = res.data;
      setTgStatus(data.status);
      setTgFeedback({
        tone: data.ok ? 'ok' : 'err',
        text: data.ok
          ? `Verified @${data.username || slot} · Delivered test message to ${data.delivered ?? 0}/${data.attempted ?? 0} channel(s)/group(s).`
          : data.error || 'Bot verification failed.',
      });
    } catch (err) {
      setTgFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Bot verification failed.',
      });
    } finally {
      setTgBusyAction(null);
    }
  };

  const handleTestAlertBroadcast = async (type: 'ENTRY' | 'OPPORTUNITY_MISSED' | 'WIN_PROFIT') => {
    setTgBusyAction(`dispatch-${type}`);
    setTgFeedback(null);
    try {
      const topSig = store.aiSignals[0];
      const res = await binanceApi.dispatchTelegramAlert({
        type,
        symbol: topSig?.symbol || 'BTCUSDT',
        market: 'FUTURES',
        side: topSig?.direction === 'SHORT' ? 'SELL' : 'BUY',
        direction: topSig?.direction || 'LONG',
        notionalUsdt: 150,
        price: topSig?.currentPrice || 94250,
        score: topSig?.confidence || 86,
        pnlUsdt: 142.5,
        reason:
          type === 'OPPORTUNITY_MISSED'
            ? 'Strong setup missed due to max concurrent positions cap'
            : undefined,
        note: type === 'WIN_PROFIT' ? 'Take-Profit target hit cleanly' : undefined,
      });
      if (!res.ok) {
        throw new Error(res.error || 'Alert dispatch failed.');
      }
      const data = res.data;
      setTgStatus(data.status);
      setTgFeedback({
        tone: data.sentCount > 0 ? 'ok' : 'err',
        text:
          data.sentCount > 0
            ? `Bot 1 delivered ${type.replace('_', ' ')} alert to ${data.sentCount}/${data.attemptedCount} target(s).`
            : data.skippedReason || 'No active Bot 1 channels delivered (verify Bot 1 token & channel permissions).',
      });
    } catch (err) {
      setTgFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Alert dispatch failed.',
      });
    } finally {
      setTgBusyAction(null);
    }
  };

  const handlePollAssistant = async () => {
    setTgBusyAction('poll-bot2');
    setTgFeedback(null);
    try {
      const res = await binanceApi.pollTelegramAssistant();
      if (!res.ok) {
        throw new Error(res.error || 'Bot 2 polling failed.');
      }
      const data = res.data;
      setTgStatus(data.status);
      setTgFeedback({
        tone: data.ok ? 'ok' : 'err',
        text: data.ok
          ? `Bot 2 Assistant checked Telegram: processed ${data.updatesProcessed} update(s), sent ${data.repliesSent} reply(ies).`
          : data.error || 'Bot 2 polling reported an issue.',
      });
    } catch (err) {
      setTgFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Bot 2 polling failed.',
      });
    } finally {
      setTgBusyAction(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header & Tab Bar */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#38BDF8]" />
            <h1 className="font-display text-lg font-bold text-[#F8FAFC]">
              Communication & Telegram Center
            </h1>
          </div>
          <p className="text-xs text-[#9DA7B5] max-w-2xl">
            Live AI-first Client ↔ Admin support with automatic human escalation, targeted Admin notification channels, and dual Telegram bots for trade alerts and group AI assistance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('support')}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              tab === 'support'
                ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#E0F2FE]'
                : 'border-white/[0.08] bg-[#06070A] text-[#9DA7B5] hover:text-[#F8FAFC]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Client ↔ Admin Support</span>
            {auth.escalatedSupportCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#F6465D]/20 text-[#FDA4AF] font-mono text-[10px] tabular-nums">
                {auth.escalatedSupportCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('groups')}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              tab === 'groups'
                ? 'border-[#A78BFA]/55 bg-[#A78BFA]/15 text-[#EDE9FE]'
                : 'border-white/[0.08] bg-[#06070A] text-[#9DA7B5] hover:text-[#F8FAFC]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Live Groups</span>
            {auth.commGroups.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#A78BFA]/20 text-[#DDD6FE] font-mono text-[10px] tabular-nums">
                {auth.commGroups.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('notifications')}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              tab === 'notifications'
                ? 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#FEF3C7]'
                : 'border-white/[0.08] bg-[#06070A] text-[#9DA7B5] hover:text-[#F8FAFC]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Notification Channels</span>
            {auth.unreadNotificationsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#F0B90B]/20 text-[#FCD34D] font-mono text-[10px] tabular-nums">
                {auth.unreadNotificationsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('telegram')}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              tab === 'telegram'
                ? 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#D1FAE5]'
                : 'border-white/[0.08] bg-[#06070A] text-[#9DA7B5] hover:text-[#F8FAFC]'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>Telegram Bots (2) & Groups</span>
          </button>
        </div>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: CLIENT <-> ADMIN LIVE SUPPORT (AI FIRST -> HUMAN ESCALATION) */}
      {/* =================================================================== */}
      {tab === 'support' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left Column: Ticket Queue / Controls */}
          <div className="xl:col-span-4 rounded-xl border border-white/[0.08] bg-[#0B0E13] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F8FAFC]">
                {auth.isAdmin ? 'Admin Support Queue' : 'My Support Channels'}
              </span>
              {auth.user && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void auth.refreshCommunicationData()}
                    title="Refresh threads"
                    className="p-1.5 rounded border border-white/[0.08] text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(null);
                      setThreadMessages([]);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#38BDF8] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> New Ticket
                  </button>
                </div>
              )}
            </div>

            {auth.user ? (
              <>
                {auth.isAdmin && (
                  <div className="px-3 py-2 border-b border-white/[0.06] flex flex-wrap gap-1 text-[10px] font-mono">
                    {(['ALL', 'ESCALATED_ADMIN', 'AI_ACTIVE', 'RESOLVED'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setThreadStatusFilter(f)}
                        className={`px-2 py-1 rounded border cursor-pointer ${
                          threadStatusFilter === f
                            ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#E0F2FE]'
                            : 'border-white/[0.07] bg-[#06070A] text-[#848E9C]'
                        }`}
                      >
                        {f === 'ALL' ? 'ALL' : f === 'ESCALATED_ADMIN' ? 'ESCALATED' : f === 'AI_ACTIVE' ? 'AI' : 'RESOLVED'}
                      </button>
                    ))}
                  </div>
                )}

                <div className="divide-y divide-white/[0.06] max-h-[520px] overflow-y-auto">
                  {filteredThreads.length === 0 ? (
                    <div className="p-5 text-xs text-[#848E9C] space-y-2">
                      <p>No support tickets yet.</p>
                      <p className="text-[11px] text-[#6E7785]">
                        Start typing on the right—our AI Support Specialist will troubleshoot immediately and escalate to a human Admin if severe or unresolved.
                      </p>
                    </div>
                  ) : (
                    filteredThreads.map((thr) => {
                      const active = thr.threadId === activeThread?.threadId;
                      const st = STATUS_BADGE[thr.status] ?? STATUS_BADGE.AI_ACTIVE;
                      return (
                        <button
                          key={thr.threadId}
                          type="button"
                          onClick={() => void openThread(thr)}
                          className={`w-full text-left p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                            active ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                              {auth.isAdmin ? `${thr.userDisplayName} · ${thr.category}` : thr.category}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded-sm border font-mono text-[9px] shrink-0 ${st.cls}`}>
                              {st.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#9DA7B5] line-clamp-2">
                            {thr.lastMessagePreview || 'Conversation opened'}
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#6E7785]">
                            <span className={`px-1.5 py-0.2 rounded border ${SEVERITY_STYLES[thr.severity] || SEVERITY_STYLES.LOW}`}>
                              {thr.severity}
                            </span>
                            <span>{fmtTime(thr.updatedAtMs)}</span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="p-4 space-y-3 text-xs text-[#9DA7B5]">
                <p>
                  You can test AI troubleshooting immediately on the right. Sign in with Google to persist tickets and escalate live to a human Admin.
                </p>
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="w-full py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] text-[#06070A] font-semibold cursor-pointer"
                >
                  Sign In to Sync Support Tickets
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Live Conversation Transcript & Controls */}
          <div className="xl:col-span-8 rounded-xl border border-white/[0.08] bg-[#0B0E13] flex flex-col overflow-hidden">
            {/* Thread Header */}
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span className="text-xs font-semibold text-[#F8FAFC]">
                    {activeThread
                      ? `${activeThread.userDisplayName} · ${activeThread.category}`
                      : 'New AI-Conducted Support Channel'}
                  </span>
                  {activeThread && (
                    <span
                      className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] ${
                        (STATUS_BADGE[activeThread.status] ?? STATUS_BADGE.AI_ACTIVE).cls
                      }`}
                    >
                      {(STATUS_BADGE[activeThread.status] ?? STATUS_BADGE.AI_ACTIVE).label}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#6E7785]">
                  AI conducts first-line troubleshooting; severe or unresolved matters escalate straight to a Human Admin.
                </div>
              </div>

              {activeThread && auth.user && (
                <div className="flex items-center gap-2">
                  {activeThread.status !== 'ESCALATED_ADMIN' && activeThread.status !== 'RESOLVED' && (
                    <button
                      type="button"
                      onClick={() => void auth.escalateSupportThread(activeThread.threadId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#F6465D]/45 bg-[#F6465D]/12 text-[#FDA4AF] hover:bg-[#F6465D]/20 text-[11px] font-medium cursor-pointer"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Escalate to Human Admin
                    </button>
                  )}
                  {activeThread.status !== 'RESOLVED' && (
                    <button
                      type="button"
                      onClick={() => void auth.resolveSupportThread(activeThread.threadId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#0ECB81]/45 bg-[#0ECB81]/12 text-[#6EE7B7] hover:bg-[#0ECB81]/20 text-[11px] font-medium cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark Resolved
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeThread?.status === 'ESCALATED_ADMIN' && (
              <div className="px-4 py-2 border-b border-[#F6465D]/30 bg-[#1A0B0F] flex items-center gap-2 text-xs text-[#FECDD3]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#F6465D] shrink-0" />
                <span>
                  <strong>Escalated to Human Admin</strong>
                  {activeThread.escalationReason ? ` — ${activeThread.escalationReason}` : ''}
                </span>
              </div>
            )}

            {/* Transcript */}
            <div className="p-4 space-y-3 min-h-[280px] max-h-[420px] overflow-y-auto bg-[#06070A]">
              {!auth.user ? (
                guestTranscript.length === 0 ? (
                  <div className="text-xs text-[#848E9C] py-8 text-center">
                    Describe your Binance sync, Autopilot, P2P M-Pesa, or account question below to begin AI-guided triage.
                  </div>
                ) : (
                  guestTranscript.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.role === 'CLIENT' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs space-y-1 ${
                          m.role === 'CLIENT'
                            ? 'bg-[#1D4ED8]/20 border border-[#3B82F6]/35 text-[#F8FAFC]'
                            : 'bg-[#0B0E13] border border-white/[0.08] text-[#CBD5E1]'
                        }`}
                      >
                        <div className="text-[10px] font-mono text-[#38BDF8]">
                          {m.role === 'CLIENT' ? 'You' : 'AI Support Specialist'}
                        </div>
                        <div className="whitespace-pre-wrap leading-relaxed">{m.text}</div>
                        {m.escalated && (
                          <div className="pt-1 text-[10.5px] text-[#FDA4AF]">
                            Escalation recommended — sign in to route live to an Admin agent.
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )
              ) : loadingMessages ? (
                <div className="text-xs font-mono text-[#848E9C] py-8 text-center">
                  Loading support transcript…
                </div>
              ) : threadMessages.length === 0 ? (
                <div className="text-xs text-[#848E9C] py-8 text-center">
                  Send your first message below. AI Support responds instantaneously and escalates severe matters to Human Admin.
                </div>
              ) : (
                threadMessages.map((m) => {
                  const isClient = m.senderRole === 'CLIENT';
                  const isAdm = m.senderRole === 'ADMIN';
                  return (
                    <div
                      key={m.id}
                      className={`flex ${isClient ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs space-y-1 border ${
                          isClient
                            ? 'bg-[#1D4ED8]/20 border-[#3B82F6]/35 text-[#F8FAFC]'
                            : isAdm
                              ? 'bg-[#0C291E] border-[#0ECB81]/45 text-[#ECFDF5]'
                              : 'bg-[#0B0E13] border-white/[0.08] text-[#CBD5E1]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[10px] font-mono">
                          <span
                            className={
                              isClient
                                ? 'text-[#93C5FD]'
                                : isAdm
                                  ? 'text-[#0ECB81] font-semibold'
                                  : 'text-[#38BDF8]'
                            }
                          >
                            {m.senderName} ({m.senderRole})
                          </span>
                          <span className="text-[#6E7785] tabular-nums">{fmtTime(m.createdAtMs)}</span>
                        </div>
                        <div className="whitespace-pre-wrap leading-relaxed">{m.body}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Client Composer */}
            {(!activeThread || !auth.user || activeThread.uid === auth.user.uid) && (
              <form
                onSubmit={(e) => void handleSendClientSupport(e)}
                className="p-3.5 border-t border-white/[0.08] bg-[#080A0F] space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Support topic category"
                    value={supportCategory}
                    onChange={(e) => setSupportCategory(e.target.value as SupportCategory)}
                    className="px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#EAECEF]"
                  >
                    {SUPPORT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={supportDraft}
                    onChange={(e) => setSupportDraft(e.target.value)}
                    placeholder="Describe your issue (type 'escalate to admin' anytime for human takeover)…"
                    maxLength={1500}
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:outline-none focus:border-[#38BDF8]/60"
                  />
                  <button
                    type="submit"
                    disabled={sendingSupport || !supportDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-40 text-[#06070A] text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingSupport ? 'Routing…' : 'Send'}
                  </button>
                </div>
              </form>
            )}

            {/* Human Admin Live Agent Reply Bar */}
            {auth.isAdmin && activeThread && (
              <div className="p-3.5 border-t border-[#0ECB81]/25 bg-[#071510] space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#6EE7B7]">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>HUMAN ADMIN REPLY CHANNEL · Responding to {activeThread.userDisplayName}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={adminReplyDraft}
                    onChange={(e) => setAdminReplyDraft(e.target.value)}
                    placeholder="Write direct human Admin response to client…"
                    maxLength={1500}
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-[#0ECB81]/35 bg-[#06070A] text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:outline-none focus:border-[#0ECB81]"
                  />
                  <button
                    type="button"
                    disabled={sendingSupport || !adminReplyDraft.trim()}
                    onClick={() => void handleAdminReply(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] disabled:opacity-40 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    Reply as Admin
                  </button>
                  <button
                    type="button"
                    disabled={sendingSupport || !adminReplyDraft.trim()}
                    onClick={() => void handleAdminReply(true)}
                    className="px-3 py-1.5 rounded-lg border border-[#0ECB81]/50 text-[#6EE7B7] hover:bg-[#0ECB81]/15 disabled:opacity-40 text-xs font-medium cursor-pointer"
                  >
                    Reply & Resolve
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 1B: LIVE MULTI-USER + ADMIN + AI COMMUNICATION GROUPS           */}
      {/* =================================================================== */}
      {tab === 'groups' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left Column: Group Directory & Creator */}
          <div className="xl:col-span-4 rounded-xl border border-white/[0.08] bg-[#0B0E13] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#A78BFA]" />
                <span className="text-xs font-semibold text-[#F8FAFC]">Trading & Desk Groups</span>
              </div>
              {auth.user && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void auth.refreshCommunicationData()}
                    title="Refresh groups"
                    className="p-1.5 rounded border border-white/[0.08] text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                  {auth.isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowCreateGroup((v) => !v)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#A78BFA] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> New Group
                    </button>
                  )}
                </div>
              )}
            </div>

            {auth.isAdmin && showCreateGroup && (
              <form
                onSubmit={(e) => void handleCreateGroup(e)}
                className="p-3.5 border-b border-white/[0.08] bg-[#0D0B16] space-y-2.5 text-xs"
              >
                <div className="font-mono text-[10px] uppercase text-[#C4B5FD]">
                  Create Live Trading Group
                </div>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Group Name (e.g. BTC Futures Desk)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                />
                <input
                  type="text"
                  maxLength={300}
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="Short topic or risk guidelines…"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    aria-label="Group visibility"
                    value={newGroupVis}
                    onChange={(e) => setNewGroupVis(e.target.value as GroupVisibility)}
                    className="px-2 py-1 rounded border border-white/[0.1] bg-[#06070A] text-[11px] text-[#F8FAFC]"
                  >
                    <option value="PUBLIC">Public (Open Join)</option>
                    <option value="INVITE">Invite-Only (VIP)</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newGroupAi}
                      onChange={(e) => setNewGroupAi(e.target.checked)}
                      className="accent-[#A78BFA]"
                    />
                    AI Moderator
                  </label>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateGroup(false)}
                    className="px-2.5 py-1 rounded border border-white/[0.1] text-[#9DA7B5] text-[11px] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={newGroupName.trim().length < 2}
                    className="px-3 py-1 rounded bg-[#A78BFA] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                  >
                    Create Room
                  </button>
                </div>
              </form>
            )}

            {!auth.user ? (
              <div className="p-5 space-y-3 text-xs text-[#9DA7B5]">
                <p>
                  Sign in with Google to join live Client + Admin + AI trading groups, or configure an external Telegram Group in the Telegram tab.
                </p>
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="w-full py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] text-[#06070A] font-semibold cursor-pointer"
                >
                  Sign In to Join Groups
                </button>
              </div>
            ) : auth.commGroups.length === 0 ? (
              <div className="p-5 text-xs text-[#848E9C] space-y-2">
                <p>No live groups created yet.</p>
                <p className="text-[11px] text-[#6E7785]">
                  {auth.isAdmin
                    ? 'Click "+ New Group" above to open a Public community desk or Invite-Only VIP group with AI assistance.'
                    : 'An Admin can open Public or Invite-Only groups here. You can also connect a Telegram Group in the Telegram tab.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] max-h-[520px] overflow-y-auto">
                {auth.commGroups.map((grp) => {
                  const active = grp.groupId === activeGroup?.groupId;
                  const joined = auth.myGroupIds.includes(grp.groupId);
                  return (
                    <button
                      key={grp.groupId}
                      type="button"
                      onClick={() => void openGroupRoom(grp)}
                      className={`w-full text-left p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                        active ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                          {grp.name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-sm border font-mono text-[9px] shrink-0 ${
                            grp.visibility === 'INVITE'
                              ? 'border-[#F0B90B]/45 bg-[#F0B90B]/12 text-[#FCD34D]'
                              : 'border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#6EE7B7]'
                          }`}
                        >
                          {grp.visibility}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#9DA7B5] line-clamp-2">
                        {grp.lastMessagePreview || grp.description || 'Active trading room'}
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#6E7785]">
                        <span>
                          {grp.memberCount} member{grp.memberCount === 1 ? '' : 's'}
                          {grp.aiEnabled ? ' · AI ON' : ''}
                          {joined ? ' · JOINED' : ''}
                        </span>
                        <span>{fmtTime(grp.updatedAtMs)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Column: Live Group Conversation & Member Management */}
          <div className="xl:col-span-8 rounded-xl border border-white/[0.08] bg-[#0B0E13] flex flex-col overflow-hidden">
            {!activeGroup ? (
              <div className="p-10 text-center space-y-3 text-xs text-[#848E9C]">
                <Users className="w-8 h-8 text-[#A78BFA] mx-auto opacity-80" />
                <div className="text-sm font-semibold text-[#F8FAFC]">
                  Select or Create a Live Group
                </div>
                <p className="max-w-md mx-auto leading-relaxed">
                  Clients, Admins, and Gemini AI collaborate inside multi-user rooms with strict Firestore access rules.
                  For Telegram Groups, open the <strong>Telegram Bots (2) & Groups</strong> tab.
                </p>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      {activeGroup.visibility === 'PUBLIC' ? (
                        <Globe className="w-3.5 h-3.5 text-[#0ECB81]" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-[#F0B90B]" />
                      )}
                      <span className="text-xs font-semibold text-[#F8FAFC]">
                        {activeGroup.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-sm border border-white/[0.1] bg-[#06070A] font-mono text-[9px] text-[#9DA7B5]">
                        {activeGroup.memberCount} members
                      </span>
                      {activeGroup.aiEnabled && (
                        <span className="px-1.5 py-0.5 rounded-sm border border-[#38BDF8]/40 bg-[#38BDF8]/10 font-mono text-[9px] text-[#7DD3FC]">
                          AI MODERATED
                        </span>
                      )}
                    </div>
                    {activeGroup.description && (
                      <div className="text-[11px] text-[#6E7785]">{activeGroup.description}</div>
                    )}
                  </div>

                  {auth.user && (
                    <div className="flex flex-wrap items-center gap-2">
                      {!isMemberOfActiveGroup && activeGroup.visibility === 'PUBLIC' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await auth.joinPublicCommGroup(activeGroup.groupId);
                            if (ok) await openGroupRoom(activeGroup);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#0ECB81] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" /> Join Group
                        </button>
                      )}
                      {isMemberOfActiveGroup && !auth.isAdmin && (
                        <button
                          type="button"
                          onClick={() => void auth.leaveCommGroup(activeGroup.groupId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.12] text-[#CBD5E1] text-[11px] cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" /> Leave
                        </button>
                      )}
                      {(auth.isAdmin || isMemberOfActiveGroup) && (
                        <button
                          type="button"
                          onClick={async () => {
                            const next = !showMemberDrawer;
                            setShowMemberDrawer(next);
                            if (next) {
                              const members = await auth.loadGroupMembers(activeGroup.groupId);
                              setGroupMembers(members);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#A78BFA]/40 bg-[#A78BFA]/10 text-[#DDD6FE] text-[11px] cursor-pointer"
                        >
                          <Users className="w-3.5 h-3.5" />
                          Members ({groupMembers.length || activeGroup.memberCount})
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Collapsible Member Roster / Admin Invite Panel */}
                {showMemberDrawer && (
                  <div className="p-3.5 border-b border-white/[0.08] bg-[#0D1018] space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase text-[#C4B5FD]">
                        Active Group Members ({groupMembers.length})
                      </span>
                      {auth.isAdmin && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label="Select user to invite"
                            value={inviteUid}
                            onChange={(e) => setInviteUid(e.target.value)}
                            className="px-2 py-1 rounded border border-white/[0.12] bg-[#06070A] text-[11px] text-[#F8FAFC]"
                          >
                            <option value="">Select user to add…</option>
                            {adminUsers
                              .filter((u) => !groupMembers.some((m) => m.uid === u.profile.uid))
                              .map((u) => (
                                <option key={u.profile.uid} value={u.profile.uid}>
                                  {u.profile.displayName} ({u.profile.role})
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            disabled={!inviteUid}
                            onClick={() => void handleAddInviteMember()}
                            className="px-2.5 py-1 rounded bg-[#A78BFA] disabled:opacity-40 text-[#06070A] text-[11px] font-semibold cursor-pointer"
                          >
                            Add Member
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {groupMembers.map((m) => (
                        <span
                          key={m.uid}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-white/[0.1] bg-[#06070A] text-[11px] text-[#CBD5E1]"
                        >
                          <span>
                            {m.displayName}
                            {m.role === 'ADMIN' ? ' (Admin)' : ''}
                          </span>
                          {auth.isAdmin && m.uid !== auth.user?.uid && (
                            <button
                              type="button"
                              aria-label={`Remove ${m.displayName}`}
                              onClick={async () => {
                                const ok = await auth.removeMemberFromCommGroup(
                                  activeGroup.groupId,
                                  m.uid
                                );
                                if (ok) {
                                  const next = await auth.loadGroupMembers(activeGroup.groupId);
                                  setGroupMembers(next);
                                }
                              }}
                              className="text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Group Transcript */}
                <div className="p-4 space-y-3 min-h-[300px] max-h-[420px] overflow-y-auto bg-[#06070A]">
                  {loadingGroupRoom ? (
                    <div className="text-xs font-mono text-[#848E9C] py-8 text-center">
                      Loading group messages…
                    </div>
                  ) : groupMessages.length === 0 ? (
                    <div className="text-xs text-[#848E9C] py-8 text-center">
                      No messages in <strong>{activeGroup.name}</strong> yet. Say hello or mention{' '}
                      <code className="text-[#38BDF8]">@AI</code> to bring Gemini AI into the room.
                    </div>
                  ) : (
                    groupMessages.map((m) => {
                      const isSelf = m.senderUid === auth.user?.uid && m.senderRole !== 'AI';
                      const isAi = m.senderRole === 'AI';
                      const isAdm = m.senderRole === 'ADMIN';
                      return (
                        <div
                          key={m.id}
                          className={`flex ${isSelf ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs space-y-1 border ${
                              isAi
                                ? 'bg-[#08131E] border-[#38BDF8]/35 text-[#E0F2FE]'
                                : isAdm
                                  ? 'bg-[#0C291E] border-[#0ECB81]/45 text-[#ECFDF5]'
                                  : isSelf
                                    ? 'bg-[#2E1065]/30 border-[#A78BFA]/40 text-[#F8FAFC]'
                                    : 'bg-[#0B0E13] border-white/[0.08] text-[#CBD5E1]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 text-[10px] font-mono">
                              <span
                                className={
                                  isAi
                                    ? 'text-[#38BDF8] font-semibold'
                                    : isAdm
                                      ? 'text-[#0ECB81] font-semibold'
                                      : 'text-[#C4B5FD]'
                                }
                              >
                                {m.senderName} ({m.senderRole})
                              </span>
                              <span className="text-[#6E7785] tabular-nums">
                                {fmtTime(m.createdAtMs)}
                              </span>
                            </div>
                            <div className="whitespace-pre-wrap leading-relaxed">{m.body}</div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Group Message Composer */}
                {auth.user && (
                  <form
                    onSubmit={(e) => void handleSendGroupMessage(e)}
                    className="p-3.5 border-t border-white/[0.08] bg-[#080A0F] space-y-2"
                  >
                    {activeGroup.aiEnabled && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9DA7B5]">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={groupAskAi}
                            onChange={(e) => setGroupAskAi(e.target.checked)}
                            className="accent-[#38BDF8]"
                          />
                          <span>Ask AI to reply in group (or include @AI / ?)</span>
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setGroupDraft((prev) =>
                              prev.includes('@AI') ? prev : `@AI ${prev}`.trimStart()
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#7DD3FC] font-mono text-[10px] cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3" /> Mention @AI
                        </button>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={groupDraft}
                        onChange={(e) => setGroupDraft(e.target.value)}
                        placeholder={
                          isMemberOfActiveGroup || auth.isAdmin
                            ? `Message ${activeGroup.name}…`
                            : `Click Send to auto-join ${activeGroup.name} and post…`
                        }
                        maxLength={1800}
                        className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:outline-none focus:border-[#A78BFA]/60"
                      />
                      <button
                        type="submit"
                        disabled={sendingGroupMsg || !groupDraft.trim()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#A78BFA] hover:bg-[#C4B5FD] disabled:opacity-40 text-[#06070A] text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {sendingGroupMsg ? 'Posting…' : 'Post'}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: ADMIN NOTIFICATION CHANNELS (BROADCAST & CLIENT-TARGETED)     */}
      {/* =================================================================== */}
      {tab === 'notifications' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Notification Inbox */}
          <div
            className={`${
              auth.isAdmin ? 'xl:col-span-7' : 'xl:col-span-12'
            } rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden`}
          >
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#F0B90B]" />
                <span className="text-xs font-semibold text-[#F8FAFC]">
                  Client Notification Feed
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">
                  ({auth.unreadNotificationsCount} unread)
                </span>
              </div>

              {auth.user && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setNotifFilter(notifFilter === 'ALL' ? 'UNREAD' : 'ALL')}
                    className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#06070A] text-[11px] font-mono text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    Filter: {notifFilter}
                  </button>
                  {auth.unreadNotificationsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void auth.markAllNotificationsRead()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[11px] font-mono text-[#6EE7B7] cursor-pointer"
                    >
                      <Check className="w-3 h-3" /> Mark All Read
                    </button>
                  )}
                </div>
              )}
            </div>

            {!auth.user ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-xs text-[#9DA7B5]">
                  Sign in with Google to receive live Admin announcements and targeted account notifications.
                </p>
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="px-4 py-2 rounded-lg bg-[#0ECB81] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            ) : visibleNotifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#848E9C]">
                {notifFilter === 'UNREAD'
                  ? 'All notifications are caught up.'
                  : 'No Admin notifications published yet.'}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] max-h-[540px] overflow-y-auto">
                {visibleNotifications.map((n) => {
                  const isRead = auth.readNotificationIds.includes(n.id);
                  const sevCls =
                    n.severity === 'critical'
                      ? 'border-[#F6465D]/40 text-[#FDA4AF] bg-[#F6465D]/12'
                      : n.severity === 'warning'
                        ? 'border-[#F0B90B]/40 text-[#FCD34D] bg-[#F0B90B]/12'
                        : n.severity === 'success'
                          ? 'border-[#0ECB81]/40 text-[#6EE7B7] bg-[#0ECB81]/12'
                          : 'border-[#38BDF8]/40 text-[#7DD3FC] bg-[#38BDF8]/12';

                  return (
                    <div
                      key={n.id}
                      onClick={() => {
                        if (!isRead) void auth.markNotificationRead(n.id);
                      }}
                      className={`p-4 space-y-1.5 transition-colors cursor-pointer ${
                        isRead ? 'bg-[#0B0E13] opacity-80' : 'bg-[#0E131B] hover:bg-[#121923]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`px-1.5 py-0.5 rounded-sm border font-mono text-[9px] uppercase ${sevCls}`}>
                            {n.severity}
                          </span>
                          <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                            {n.title}
                          </span>
                          {!isRead && (
                            <span className="px-1.5 py-0.5 rounded-sm bg-[#F0B90B]/20 text-[#F0B90B] font-mono text-[9px]">
                              NEW
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-[#6E7785]">
                          {fmtTime(n.createdAtMs)}
                        </span>
                      </div>

                      <p className="text-xs text-[#CBD5E1] leading-relaxed">{n.body}</p>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10.5px] font-mono text-[#6E7785]">
                        <span>
                          From {n.createdByName} · Target: {n.targetUid === 'ALL' ? 'All Clients' : 'Direct'}
                        </span>
                        {n.actionModule && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!isRead) void auth.markNotificationRead(n.id);
                              onJumpToModule(n.actionModule as ModuleId);
                            }}
                            className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline cursor-pointer"
                          >
                            <span>Open {n.actionModule}</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Admin Broadcast Composer */}
          {auth.isAdmin && (
            <div className="xl:col-span-5 rounded-xl border border-[#F0B90B]/30 bg-[#0B0E13] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.07] bg-[#141108] flex items-center gap-2">
                <Send className="w-4 h-4 text-[#F0B90B]" />
                <span className="text-xs font-semibold text-[#FEF3C7]">
                  Admin Notification Dispatcher
                </span>
              </div>
              <form onSubmit={(e) => void handlePublishNotification(e)} className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9DA7B5]">Target Audience</label>
                    <select
                      value={notifTargetUid}
                      onChange={(e) => setNotifTargetUid(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                    >
                      <option value="ALL">All Clients (Global Broadcast)</option>
                      {adminUsers.map((u) => (
                        <option key={u.profile.uid} value={u.profile.uid}>
                          {u.profile.displayName} ({u.profile.role})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9DA7B5]">Severity</label>
                    <select
                      value={notifSeverity}
                      onChange={(e) => setNotifSeverity(e.target.value as AdminNotificationSeverity)}
                      className="w-full px-2.5 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                    >
                      <option value="info">Info</option>
                      <option value="success">Success</option>
                      <option value="warning">Warning</option>
                      <option value="critical">Critical Alert</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9DA7B5]">Headline</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={notifTitle}
                    onChange={(e) => setNotifTitle(e.target.value)}
                    placeholder="e.g., High CPI Volatility Protection Active"
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9DA7B5]">Message</label>
                  <textarea
                    required
                    rows={4}
                    maxLength={1200}
                    value={notifBody}
                    onChange={(e) => setNotifBody(e.target.value)}
                    placeholder="Write announcement, risk update, or direct client notice…"
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9DA7B5]">Optional Jump Module</label>
                  <select
                    value={notifModule}
                    onChange={(e) => setNotifModule(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                  >
                    <option value="">None</option>
                    <option value="autopilot">24/7 Autopilot</option>
                    <option value="binance">Binance Monitor</option>
                    <option value="calendar">Economic Calendar</option>
                    <option value="futures">Futures Trading</option>
                    <option value="p2p">P2P M-Pesa</option>
                    <option value="comms">Communication Hub</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={sendingNotif || !notifTitle.trim() || !notifBody.trim()}
                  className="w-full py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-40 text-[#06070A] font-semibold cursor-pointer"
                >
                  {sendingNotif ? 'Publishing…' : 'Send Notification to Channel'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: DUAL TELEGRAM BOTS (BOT 1 TRADE ALERTS + BOT 2 AI ASSISTANT) */}
      {/* =================================================================== */}
      {tab === 'telegram' && (
        <div className="space-y-4">
          {!store.isOperatorUnlocked && (
            <div className="rounded-xl border border-[#F0B90B]/35 bg-[#181308] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[#FEF3C7]">
                <Lock className="w-4 h-4 text-[#F0B90B] shrink-0" />
                <span>
                  Unlock your Operator Session to modify Telegram Bot tokens, add Channels/Groups, dispatch live test alerts, or view full delivery logs.
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenUnlockModal}
                className="px-3.5 py-1.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold cursor-pointer"
              >
                Unlock Operator Session
              </button>
            </div>
          )}

          {tgFeedback && (
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs ${
                tgFeedback.tone === 'ok'
                  ? 'border-[#0ECB81]/40 bg-[#071D15] text-[#6EE7B7]'
                  : 'border-[#F6465D]/40 bg-[#1A0B0F] text-[#FDA4AF]'
              }`}
            >
              {tgFeedback.text}
            </div>
          )}

          {/* Dual Bot Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Bot 1: Trade & Telemetry Notifier */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#0ECB81]/15 border border-[#0ECB81]/35 font-mono text-[10px] text-[#0ECB81]">
                      BOT 1
                    </span>
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">
                      Trade & Opportunity Notifier
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#9DA7B5] mt-1">
                    Broadcasts trade entries made, best opportunities missed/lost, wins & profits secured, and capital protection cancellations/closes to Channels & Groups.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-mono text-[#EAECEF] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={bot1Enabled}
                    disabled={!store.isOperatorUnlocked}
                    onChange={(e) => setBot1Enabled(e.target.checked)}
                    className="accent-[#0ECB81]"
                  />
                  Active
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono bg-[#06070A] border border-white/[0.06] rounded-lg px-3 py-2">
                <span className="text-[#848E9C] flex flex-wrap items-center gap-2">
                  <span>
                    Status:{' '}
                    <strong className={tgStatus?.bot1.configured ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                      {tgStatus?.bot1.configured
                        ? `CONFIGURED (${tgStatus.bot1.source.toUpperCase()} ${tgStatus.bot1.mask || ''})`
                        : 'NOT CONFIGURED'}
                    </strong>
                  </span>
                  {tgStatus?.bot1.configured && !tgStatus.bot1.enabled && (
                    <span className="px-1.5 py-0.5 rounded bg-[#F0B90B]/15 border border-[#F0B90B]/35 text-[#F0B90B] text-[10px]">
                      PAUSED — check Active &amp; Save
                    </span>
                  )}
                </span>
                {tgStatus?.bot1.username && (
                  <span className="text-[#38BDF8]">@{tgStatus.bot1.username}</span>
                )}
              </div>

              {store.isOperatorUnlocked && (
                <div className="space-y-2">
                  <input
                    type="password"
                    autoComplete="off"
                    value={bot1TokenInput}
                    onChange={(e) => setBot1TokenInput(e.target.value)}
                    placeholder="Attach/update Bot 1 token (sealed AES-256-GCM in server memory)…"
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs font-mono text-[#F8FAFC] placeholder-[#6E7785]"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={tgBusyAction !== null}
                      onClick={() => void handleTestBot('bot1', true)}
                      className="px-2.5 py-1.5 rounded-md border border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#6EE7B7] text-[11px] font-medium cursor-pointer"
                    >
                      Verify Bot 1 & Ping Channels
                    </button>
                    <button
                      type="button"
                      disabled={tgBusyAction !== null}
                      onClick={() => void handleTestAlertBroadcast('ENTRY')}
                      className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] text-[#CBD5E1] text-[11px] cursor-pointer"
                    >
                      Test Entry Alert
                    </button>
                    <button
                      type="button"
                      disabled={tgBusyAction !== null}
                      onClick={() => void handleTestAlertBroadcast('OPPORTUNITY_MISSED')}
                      className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] text-[#CBD5E1] text-[11px] cursor-pointer"
                    >
                      Test Missed Opportunity
                    </button>
                    <button
                      type="button"
                      disabled={tgBusyAction !== null}
                      onClick={() => void handleTestAlertBroadcast('WIN_PROFIT')}
                      className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] text-[#CBD5E1] text-[11px] cursor-pointer"
                    >
                      Test Win / Profit
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Bot 2: Telegram AI Assistant */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/35 font-mono text-[10px] text-[#38BDF8]">
                      BOT 2
                    </span>
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">
                      Telegram AI Assistant
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#9DA7B5] mt-1">
                    Answers member questions, /status, /signals, and /help directly inside your configured Telegram Channels & Groups.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-mono text-[#EAECEF] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={bot2Enabled}
                    disabled={!store.isOperatorUnlocked}
                    onChange={(e) => setBot2Enabled(e.target.checked)}
                    className="accent-[#38BDF8]"
                  />
                  Active
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono bg-[#06070A] border border-white/[0.06] rounded-lg px-3 py-2">
                <span className="text-[#848E9C] flex flex-wrap items-center gap-2">
                  <span>
                    Status:{' '}
                    <strong className={tgStatus?.bot2.configured ? 'text-[#38BDF8]' : 'text-[#F0B90B]'}>
                      {tgStatus?.bot2.configured
                        ? `CONFIGURED (${tgStatus.bot2.source.toUpperCase()} ${tgStatus.bot2.mask || ''})`
                        : 'NOT CONFIGURED'}
                    </strong>
                  </span>
                  {tgStatus?.bot2.configured && !tgStatus.bot2.enabled && (
                    <span className="px-1.5 py-0.5 rounded bg-[#F0B90B]/15 border border-[#F0B90B]/35 text-[#F0B90B] text-[10px]">
                      PAUSED — check Active &amp; Save
                    </span>
                  )}
                </span>
                {tgStatus?.bot2.username && (
                  <span className="text-[#38BDF8]">@{tgStatus.bot2.username}</span>
                )}
              </div>

              {store.isOperatorUnlocked && (
                <div className="space-y-2.5">
                  <input
                    type="password"
                    autoComplete="off"
                    value={bot2TokenInput}
                    onChange={(e) => setBot2TokenInput(e.target.value)}
                    placeholder="Attach/update Bot 2 token (sealed AES-256-GCM in server memory)…"
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs font-mono text-[#F8FAFC] placeholder-[#6E7785]"
                  />
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#CBD5E1]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bot2PollingEnabled}
                        onChange={(e) => setBot2PollingEnabled(e.target.checked)}
                        className="accent-[#38BDF8]"
                      />
                      Auto-poll Group & Channel updates (12s)
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={respondAllChannel}
                        onChange={(e) => setRespondAllChannel(e.target.checked)}
                        className="accent-[#38BDF8]"
                      />
                      Reply to all channel posts
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={respondAllGroup}
                        onChange={(e) => setRespondAllGroup(e.target.checked)}
                        className="accent-[#38BDF8]"
                      />
                      Reply to all Group messages
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={tgBusyAction !== null}
                      onClick={() => void handleTestBot('bot2', true)}
                      className="px-2.5 py-1.5 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#7DD3FC] text-[11px] font-medium cursor-pointer"
                    >
                      Verify Bot 2 & Ping Channels
                    </button>
                    <button
                      type="button"
                      disabled={tgBusyAction !== null}
                      onClick={() => void handlePollAssistant()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] text-[#CBD5E1] text-[11px] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Poll & Reply Now
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Save Config Action */}
          {store.isOperatorUnlocked && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={tgBusyAction !== null}
                onClick={() => void handleSaveTelegram()}
                className="px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] disabled:opacity-50 text-[#06070A] text-xs font-semibold cursor-pointer"
              >
                {tgBusyAction === 'save' ? 'Saving…' : 'Save Bot Settings & Channels'}
              </button>
            </div>
          )}

          {/* Telegram Group vs Channel Setup Guide */}
          <div className="rounded-xl border border-[#38BDF8]/25 bg-[#07111A] p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 text-[#7DD3FC] font-semibold">
              <Users className="w-4 h-4" />
              <span>How to Connect Both Bots to a Telegram Group</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] text-[#CBD5E1]">
              <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3 space-y-1">
                <div className="font-mono text-[#0ECB81]">1. Add Both Bots to Your Group</div>
                <p>
                  Create your Telegram Group, add <strong>Bot 1</strong> (trade alerts) &amp;{' '}
                  <strong>Bot 2</strong> (AI assistant) as group members/admins so Bot 1 can post entries/wins/losses cleanly.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3 space-y-1">
                <div className="font-mono text-[#38BDF8]">2. Allow Bot 2 to Read Group Chat</div>
                <p>
                  In <strong>@BotFather</strong> run <code className="text-[#F8FAFC]">/setprivacy</code>{' '}
                  → select Bot 2 → choose <strong>Disable</strong> (or promote Bot 2 to Admin) and enable{' '}
                  <em>Reply to all Group messages</em> above if you want answers without <code className="text-[#F8FAFC]">@bot</code> or <code className="text-[#F8FAFC]">/status</code>.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3 space-y-1">
                <div className="font-mono text-[#F0B90B]">3. Register Group Chat ID Below</div>
                <p>
                  Choose <strong>Group</strong> below and enter its negative ID (e.g.{' '}
                  <code className="text-[#F8FAFC]">-100...</code> for supergroups or{' '}
                  <code className="text-[#F8FAFC]">-4...</code> for regular groups).
                </p>
              </div>
            </div>
          </div>

          {/* Channels & Groups Registry */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                  Connected Telegram Channels & Groups
                </h3>
                <p className="text-[11px] text-[#6E7785]">
                  Add numeric Channel/Group IDs (e.g. -1001234567890) or public @channel usernames. Add both bots as members/admins in Telegram.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {store.isOperatorUnlocked && (
                  <button
                    type="button"
                    disabled={tgBusyAction !== null}
                    onClick={() => void handleDiscoverChats()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 disabled:opacity-50 text-[#7DD3FC] text-[11px] font-medium cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    {tgBusyAction === 'discover' ? 'Detecting…' : 'Detect Groups & Diagnose'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={tgLoading}
                  onClick={() => void refreshTelegram()}
                  className="p-1.5 rounded border border-white/[0.08] text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${tgLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {store.isOperatorUnlocked && (
              <div className="p-3.5 border-b border-white/[0.06] bg-[#06070A] space-y-2">
                <form
                  onSubmit={(e) => void handleAddTarget(e)}
                  className="flex flex-wrap items-center gap-2 text-xs"
                >
                  <select
                    aria-label="Telegram target type"
                    value={newChatType}
                    onChange={(e) => setNewChatType(e.target.value as 'CHANNEL' | 'GROUP')}
                    className="px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0E13] text-xs text-[#F8FAFC]"
                  >
                    <option value="CHANNEL">Channel</option>
                    <option value="GROUP">Group</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={newChatId}
                    onChange={(e) => setNewChatId(e.target.value)}
                    placeholder="Chat ID (-100... or @channelname)"
                    className="w-56 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0E13] font-mono text-xs text-[#F8FAFC]"
                  />
                  <input
                    type="text"
                    value={newChatLabel}
                    onChange={(e) => setNewChatLabel(e.target.value)}
                    placeholder="Label (e.g. VIP Signals Channel)"
                    maxLength={48}
                    className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0E13] text-xs text-[#F8FAFC]"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#06070A] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Target
                  </button>
                </form>
                <p className="text-[11px] text-[#6E7785]">
                  Channels &amp; Supergroups always start with <code className="text-[#CBD5E1]">-100</code> (we automatically fix missing minus signs like{' '}
                  <code className="text-[#CBD5E1]">100...</code> → <code className="text-[#CBD5E1]">-100...</code>). Basic groups start with{' '}
                  <code className="text-[#CBD5E1]">-</code>. Both bots (<code className="text-[#CBD5E1]">@{tgStatus?.bot1.username || 'Bot1'}</code> and{' '}
                  <code className="text-[#CBD5E1]">@{tgStatus?.bot2.username || 'Bot2'}</code>) must be added to the chat in Telegram before testing.
                </p>
              </div>
            )}

            {store.isOperatorUnlocked && tgDiagnostics && (
              <div className="p-3.5 border-b border-white/[0.06] bg-[#070B12] space-y-3 text-xs">
                {tgDiagnostics.targetDiagnostics.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
                      Target Reachability Check
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {tgDiagnostics.targetDiagnostics.map((d) => (
                        <div
                          key={d.id}
                          className="rounded-lg border border-white/[0.07] bg-[#06070A] p-2.5 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-medium text-[#F8FAFC]">
                                {d.resolvedTitle || d.label}
                              </span>{' '}
                              <span className="font-mono text-[11px] text-[#6E7785]">({d.chatId})</span>
                            </div>
                            <div className="flex items-center gap-1.5 font-mono text-[10px]">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                                  d.bot1Reachable
                                    ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#6EE7B7]'
                                    : 'border-[#F6465D]/40 bg-[#F6465D]/12 text-[#FDA4AF]'
                                }`}
                              >
                                {d.bot1Reachable ? (
                                  <CheckCircle2 className="w-3 h-3" />
                                ) : (
                                  <AlertCircle className="w-3 h-3" />
                                )}
                                Bot 1 {d.bot1Reachable ? 'OK' : 'Blocked'}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                                  d.bot2Reachable
                                    ? 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#7DD3FC]'
                                    : 'border-[#F6465D]/40 bg-[#F6465D]/12 text-[#FDA4AF]'
                                }`}
                              >
                                {d.bot2Reachable ? (
                                  <CheckCircle2 className="w-3 h-3" />
                                ) : (
                                  <AlertCircle className="w-3 h-3" />
                                )}
                                Bot 2 {d.bot2Reachable ? 'OK' : 'Blocked'}
                              </span>
                            </div>
                          </div>
                          {d.hint && (
                            <p className="text-[11px] text-[#FBBF24] leading-snug">{d.hint}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
                    Auto-Detected Groups &amp; Channels Seen by Your Bots
                  </div>
                  {tgDiagnostics.discoveredChats.length === 0 ? (
                    <p className="text-[11px] text-[#6E7785]">
                      No recent group/channel activity detected yet. Send a quick message or command in your Telegram Group/Channel where{' '}
                      <code className="text-[#CBD5E1]">@{tgDiagnostics.bot1Username || 'Bot1'}</code> or{' '}
                      <code className="text-[#CBD5E1]">@{tgDiagnostics.bot2Username || 'Bot2'}</code> is a member, then click{' '}
                      <strong>Detect Groups &amp; Diagnose</strong> again.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {tgDiagnostics.discoveredChats.map((c) => {
                        const alreadyAdded = targets.some(
                          (t) => t.chatId.toLowerCase() === c.chatId.toLowerCase()
                        );
                        return (
                          <div
                            key={c.chatId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#06070A] px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded bg-[#38BDF8]/15 text-[#7DD3FC] font-mono text-[10px]">
                                  {c.type}
                                </span>
                                <span className="font-medium text-[#F8FAFC] truncate">{c.title}</span>
                              </div>
                              <div className="font-mono text-[11px] text-[#6E7785] truncate">
                                {c.chatId}
                                {c.seenByBot1 ? ' · Bot1 seen' : ''}
                                {c.seenByBot2 ? ' · Bot2 seen' : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={alreadyAdded || tgBusyAction !== null}
                              onClick={() => void handleAddDiscoveredChat(c)}
                              className={`shrink-0 px-2.5 py-1 rounded text-[11px] font-medium ${
                                alreadyAdded
                                  ? 'bg-[#0ECB81]/15 text-[#6EE7B7] cursor-default'
                                  : 'bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#06070A] cursor-pointer'
                              }`}
                            >
                              {alreadyAdded ? 'Added' : '+ Add Target'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.06] bg-[#080A0F] font-mono text-[10px] uppercase text-[#6E7785]">
                  <tr>
                    <th className="px-4 py-2.5">Target</th>
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-3 py-2.5">Bot 1 (Entries / Missed / Wins / Loss)</th>
                    <th className="px-3 py-2.5">Bot 2 (AI Q&A)</th>
                    {store.isOperatorUnlocked && <th className="px-4 py-2.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {targets.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[#848E9C]">
                        {store.isOperatorUnlocked
                          ? 'No Telegram Channels or Groups configured yet. Add one above or via TELEGRAM_CHANNELS in .env.'
                          : `${(tgStatus?.channelsCount ?? 0) + (tgStatus?.groupsCount ?? 0)} channel(s)/group(s) registered on server. Unlock Operator Session to view/edit IDs.`}
                      </td>
                    </tr>
                  ) : (
                    targets.map((t) => (
                      <tr key={t.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[#F8FAFC]">{t.label}</div>
                          <div className="font-mono text-[11px] text-[#6E7785]">{t.chatId}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#38BDF8]">
                          {t.type}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#CBD5E1]">
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={t.bot1Enabled}
                                onChange={(e) =>
                                  setTargets((prev) =>
                                    prev.map((x) => (x.id === t.id ? { ...x, bot1Enabled: e.target.checked } : x))
                                  )
                                }
                              />
                              On
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={t.notifyEntries}
                                onChange={(e) =>
                                  setTargets((prev) =>
                                    prev.map((x) => (x.id === t.id ? { ...x, notifyEntries: e.target.checked } : x))
                                  )
                                }
                              />
                              Entries
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={t.notifyMissedOpportunities}
                                onChange={(e) =>
                                  setTargets((prev) =>
                                    prev.map((x) =>
                                      x.id === t.id ? { ...x, notifyMissedOpportunities: e.target.checked } : x
                                    )
                                  )
                                }
                              />
                              Missed
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={t.notifyWinsProfits}
                                onChange={(e) =>
                                  setTargets((prev) =>
                                    prev.map((x) => (x.id === t.id ? { ...x, notifyWinsProfits: e.target.checked } : x))
                                  )
                                }
                              />
                              Wins
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={t.notifyLossesProtections}
                                onChange={(e) =>
                                  setTargets((prev) =>
                                    prev.map((x) =>
                                      x.id === t.id ? { ...x, notifyLossesProtections: e.target.checked } : x
                                    )
                                  )
                                }
                              />
                              Protection
                            </label>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-[11px]">
                          <label className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={t.bot2Enabled}
                              onChange={(e) =>
                                setTargets((prev) =>
                                  prev.map((x) => (x.id === t.id ? { ...x, bot2Enabled: e.target.checked } : x))
                                )
                              }
                            />
                            Assistant Active
                          </label>
                        </td>
                        {store.isOperatorUnlocked && (
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleRemoveTarget(t.id)}
                              aria-label={`Remove ${t.label}`}
                              className="p-1.5 rounded text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Delivery Logs */}
          {store.isOperatorUnlocked && tgStatus && tgStatus.logs.length > 0 && (
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F]">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                  Recent Telegram Bot Activity Log
                </h3>
              </div>
              <div className="divide-y divide-white/[0.05] max-h-[280px] overflow-y-auto">
                {tgStatus.logs.slice(0, 20).map((log) => (
                  <div key={log.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded-sm font-mono text-[9px] ${
                            log.bot === 'BOT1_TRADE'
                              ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                              : 'bg-[#38BDF8]/15 text-[#38BDF8]'
                          }`}
                        >
                          {log.bot === 'BOT1_TRADE' ? 'BOT 1' : 'BOT 2'}
                        </span>
                        <span className="font-medium text-[#F8FAFC] truncate">{log.title}</span>
                      </div>
                      <div className="text-[11px] text-[#848E9C] truncate">{log.summary}</div>
                      {log.errors.length > 0 && (
                        <div className="text-[10.5px] font-mono text-[#F6465D]">{log.errors[0]}</div>
                      )}
                    </div>
                    <div className="text-right font-mono tabular-nums text-[11px] shrink-0">
                      <div className={log.targetsDelivered > 0 ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                        {log.targetsDelivered}/{log.targetsAttempted} sent
                      </div>
                      <div className="text-[10px] text-[#6E7785]">{fmtTime(log.timestamp)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
