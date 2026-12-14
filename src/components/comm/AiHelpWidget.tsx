import React, { useRef, useState } from 'react';
import { HelpCircle, Send, Sparkles, Trash2, X } from 'lucide-react';
import { BinanceEnv, binanceApi } from '../../services/binanceClient';
import { ModuleId, TradingMode } from '../../types/trading';

interface AiHelpWidgetProps {
  activeModule: ModuleId;
  tradingMode: TradingMode;
  binanceEnv: BinanceEnv;
}

interface HelpTurn {
  id: string;
  role: 'USER' | 'AI';
  text: string;
  ts: number;
  aiPowered?: boolean;
}

const STARTER_PROMPTS = [
  'How do I connect my real Binance account safely?',
  'How does 24/7 Protection cancel bad orders?',
  'Explain Auto vs Manual TP/SL approval mode',
  'How do Telegram Bot 1 & Bot 2 work?',
];

export const AiHelpWidget: React.FC<AiHelpWidgetProps> = ({
  activeModule,
  tradingMode,
  binanceEnv,
}) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<HelpTurn[]>([
    {
      id: 'welcome',
      role: 'AI',
      text: 'Hello — I am the AI Help Assistant for Trading Ultimate Pro. Ask anything about Binance sync, 24/7 Autopilot, TP/SL protection, P2P M-Pesa, or Telegram bots.',
      ts: Date.now(),
      aiPowered: true,
    },
  ]);
  const listRef = useRef<HTMLDivElement | null>(null);

  const sendQuestion = async (rawText: string) => {
    const q = rawText.trim();
    if (!q || loading) return;
    const userTurn: HelpTurn = {
      id: `u_${Date.now()}`,
      role: 'USER',
      text: q,
      ts: Date.now(),
    };
    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    window.setTimeout(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }, 30);

    try {
      const res = await binanceApi.helpChat({
        question: q,
        history: nextHistory.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        context: {
          module: activeModule,
          tradingMode,
          binanceEnv,
        },
      });
      if (!res.ok) {
        throw new Error(res.error || 'Unable to reach AI Help service.');
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'AI',
          text: res.data.reply,
          ts: Date.now(),
          aiPowered: res.data.aiPowered,
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach AI Help service.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'AI',
          text: `Temporarily unable to reach AI service (${msg}). Please retry in a moment.`,
          ts: Date.now(),
          aiPowered: false,
        },
      ]);
    } finally {
      setLoading(false);
      window.setTimeout(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
      }, 40);
    }
  };

  return (
    <>
      {/* Persistent Floating AI-Only Help Trigger */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open AI Help Assistant"
          className="fixed bottom-5 left-4 lg:left-[262px] z-40 inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-[#38BDF8]/40 bg-[#0B121C] hover:bg-[#101C2B] text-xs font-medium text-[#E0F2FE] shadow-2xl transition-colors cursor-pointer"
        >
          <HelpCircle className="w-4 h-4 text-[#38BDF8]" strokeWidth={2} />
          <span>AI Help</span>
        </button>
      )}

      {/* AI-Only Help Panel */}
      {open && (
        <aside
          aria-label="AI Help Assistant"
          className="fixed bottom-4 left-4 lg:left-[262px] z-50 w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-white/[0.12] bg-[#0B0E13] shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080A0F] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-[#38BDF8] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F8FAFC] truncate">
                  AI Help Desk
                </div>
                <div className="text-[10px] font-mono text-[#6E7785] truncate">
                  AI-Only Instant Guide · {activeModule.toUpperCase()}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setMessages([
                    {
                      id: 'reset',
                      role: 'AI',
                      text: 'Conversation cleared. How can I help you with Trading Ultimate Pro?',
                      ts: Date.now(),
                      aiPowered: true,
                    },
                  ])
                }
                title="Clear conversation"
                className="p-1.5 rounded-md text-[#6E7785] hover:text-[#EAECEF] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close AI Help"
                className="p-1.5 rounded-md text-[#6E7785] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            ref={listRef}
            className="p-3.5 space-y-2.5 max-h-[340px] min-h-[220px] overflow-y-auto bg-[#06070A]"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'USER' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                    m.role === 'USER'
                      ? 'bg-[#1D4ED8]/25 border border-[#3B82F6]/35 text-[#F8FAFC]'
                      : 'bg-[#0B0E13] border border-white/[0.08] text-[#CBD5E1]'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{m.text}</div>
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="rounded-lg px-3 py-2 text-[11px] font-mono bg-[#0B0E13] border border-white/[0.08] text-[#38BDF8]">
                  Thinking…
                </div>
              </div>
            )}
          </div>

          {messages.length <= 2 && (
            <div className="px-3 py-2 border-t border-white/[0.06] bg-[#080A0F] flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => void sendQuestion(sp)}
                  className="text-left text-[10.5px] px-2 py-1 rounded border border-white/[0.08] bg-[#0B0E13] hover:border-[#38BDF8]/50 text-[#9DA7B5] hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  {sp}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(input);
            }}
            className="p-2.5 border-t border-white/[0.08] bg-[#080A0F] flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask AI Help anything…"
              maxLength={600}
              className="flex-1 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:outline-none focus:border-[#38BDF8]/60"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send Help Question"
              className="p-2 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-40 text-[#06070A] cursor-pointer disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </aside>
      )}
    </>
  );
};
