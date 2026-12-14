import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  Bookmark,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  EAT_SESSION_GUIDE,
  EducationProgressState,
  LESSON_TRACKS,
  LessonLevel,
  LessonTrack,
  RR_BREAKEVEN_MATRIX,
  TRADING_LESSONS,
  TradingLesson,
  loadEducationProgress,
  saveEducationProgress,
} from '../../data/tradingLessons';
import { MistakeStatRow } from '../../utils/journalAnalytics';
import { ModuleId } from '../../types/trading';

interface Props {
  topMistakes: MistakeStatRow[];
  initialLessonId?: string | null;
  onClearInitialLesson?: () => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

export const EducationAcademyPanel: React.FC<Props> = ({
  topMistakes,
  initialLessonId,
  onClearInitialLesson,
  onJumpToModule,
}) => {
  const [progress, setProgress] = useState<EducationProgressState>(() => loadEducationProgress());
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(initialLessonId ?? null);
  const [trackFilter, setTrackFilter] = useState<'ALL' | LessonTrack | 'SAVED'>('ALL');
  const [levelFilter, setLevelFilter] = useState<'ALL' | LessonLevel>('ALL');
  const [search, setSearch] = useState('');
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);

  // Sync deep-linked lesson requests from Mistake Detector / Analytics
  React.useEffect(() => {
    if (initialLessonId) {
      setSelectedLessonId(initialLessonId);
      setQuizAnswers({});
      setQuizSubmitted(false);
    }
  }, [initialLessonId]);

  const updateProgress = (updater: (prev: EducationProgressState) => EducationProgressState) => {
    setProgress((prev) => {
      const next = updater(prev);
      saveEducationProgress(next);
      return next;
    });
  };

  const toggleCompleted = (lessonId: string) => {
    updateProgress((prev) => {
      const exists = prev.completedIds.includes(lessonId);
      return {
        ...prev,
        completedIds: exists
          ? prev.completedIds.filter((x) => x !== lessonId)
          : [...prev.completedIds, lessonId],
      };
    });
  };

  const toggleBookmark = (lessonId: string) => {
    updateProgress((prev) => {
      const exists = prev.bookmarkedIds.includes(lessonId);
      return {
        ...prev,
        bookmarkedIds: exists
          ? prev.bookmarkedIds.filter((x) => x !== lessonId)
          : [...prev.bookmarkedIds, lessonId],
      };
    });
  };

  const openLesson = (id: string) => {
    setSelectedLessonId(id);
    setQuizAnswers({});
    setQuizSubmitted(false);
  };

  const closeLesson = () => {
    setSelectedLessonId(null);
    setQuizAnswers({});
    setQuizSubmitted(false);
    onClearInitialLesson?.();
  };

  // Personalized study recommendations driven directly by user's repeated mistakes
  const recommendedLessons = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ lesson: TradingLesson; reason: string }> = [];
    for (const m of topMistakes) {
      const match = TRADING_LESSONS.find((l) => l.id === m.lessonId);
      if (match && !seen.has(match.id)) {
        seen.add(match.id);
        list.push({
          lesson: match,
          reason: `Fixes "${m.tag}" (${m.count}× logged${m.totalLossCost > 0 ? ` · -$${m.totalLossCost.toFixed(0)}` : ''})`,
        });
      }
      if (list.length >= 3) break;
    }
    return list;
  }, [topMistakes]);

  const filteredLessons = useMemo(() => {
    const q = search.trim().toLowerCase();
    return TRADING_LESSONS.filter((l) => {
      if (trackFilter === 'SAVED' && !progress.bookmarkedIds.includes(l.id)) return false;
      if (trackFilter !== 'ALL' && trackFilter !== 'SAVED' && l.track !== trackFilter) return false;
      if (levelFilter !== 'ALL' && l.level !== levelFilter) return false;
      if (
        q &&
        !l.title.toLowerCase().includes(q) &&
        !l.summary.toLowerCase().includes(q) &&
        !l.track.toLowerCase().includes(q) &&
        !l.fixesMistakes.some((m) => m.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [trackFilter, levelFilter, search, progress.bookmarkedIds]);

  const activeLesson = useMemo(
    () => TRADING_LESSONS.find((l) => l.id === selectedLessonId) ?? null,
    [selectedLessonId]
  );

  const completedCount = progress.completedIds.length;
  const totalLessons = TRADING_LESSONS.length;
  const masteryPct = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;
  const quizzesPassed = Object.values(progress.quizScores).filter(
    (s) => s.total > 0 && s.correct === s.total
  ).length;

  const handleSubmitQuiz = (lesson: TradingLesson) => {
    let correct = 0;
    for (const q of lesson.quiz) {
      if (quizAnswers[q.id] === q.correctIndex) correct++;
    }
    setQuizSubmitted(true);
    updateProgress((prev) => ({
      ...prev,
      completedIds:
        correct === lesson.quiz.length && !prev.completedIds.includes(lesson.id)
          ? [...prev.completedIds, lesson.id]
          : prev.completedIds,
      quizScores: {
        ...prev.quizScores,
        [lesson.id]: { correct, total: lesson.quiz.length, completedAt: Date.now() },
      },
    }));
  };

  // Interactive Lesson Reader View
  if (activeLesson) {
    const isDone = progress.completedIds.includes(activeLesson.id);
    const isSaved = progress.bookmarkedIds.includes(activeLesson.id);
    const prevScore = progress.quizScores[activeLesson.id];
    const allAnswered = activeLesson.quiz.every((q) => typeof quizAnswers[q.id] === 'number');
    const curIndex = TRADING_LESSONS.findIndex((l) => l.id === activeLesson.id);
    const nextLesson = TRADING_LESSONS[curIndex + 1] ?? null;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={closeLesson}
            className="inline-flex items-center gap-1.5 text-xs font-mono text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Academy ({TRADING_LESSONS.length} lessons)
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleBookmark(activeLesson.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer ${
                isSaved
                  ? 'border-[#F0B90B]/50 bg-[#F0B90B]/12 text-[#F0B90B]'
                  : 'border-white/[0.09] text-[#9DA7B5] hover:text-[#F8FAFC]'
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${isSaved ? 'fill-[#F0B90B]' : ''}`} />
              {isSaved ? 'Saved' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => toggleCompleted(activeLesson.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                isDone
                  ? 'bg-[#0ECB81]/20 border border-[#0ECB81]/50 text-[#0ECB81]'
                  : 'bg-[#0ECB81] hover:bg-[#14E090] text-[#06070A]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isDone ? 'Completed' : 'Mark Complete'}
            </button>
          </div>
        </div>

        {/* Lesson Header Card */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase">
            <span className="px-1.5 py-0.5 rounded-sm bg-[#A78BFA]/15 text-[#C4B5FD] border border-[#A78BFA]/30">
              {activeLesson.code}
            </span>
            <span className="text-[#38BDF8]">{activeLesson.track}</span>
            <span className="text-[#4B5563]">·</span>
            <span
              className={
                activeLesson.level === 'Beginner'
                  ? 'text-[#0ECB81]'
                  : activeLesson.level === 'Intermediate'
                    ? 'text-[#F0B90B]'
                    : 'text-[#F6465D]'
              }
            >
              {activeLesson.level}
            </span>
            <span className="text-[#4B5563]">·</span>
            <span className="inline-flex items-center gap-1 text-[#848E9C]">
              <Clock className="w-3 h-3" /> {activeLesson.durationMin} min read
            </span>
            {prevScore && (
              <>
                <span className="text-[#4B5563]">·</span>
                <span className="text-[#0ECB81]">
                  Quiz {prevScore.correct}/{prevScore.total}
                </span>
              </>
            )}
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F8FAFC]">
            {activeLesson.title}
          </h2>
          <p className="text-sm text-[#9DA7B5] leading-relaxed max-w-3xl">
            {activeLesson.summary}
          </p>
          {activeLesson.fixesMistakes.length > 0 && (
            <div className="text-[11px] font-mono text-[#FDA4AF]">
              Targets mistakes: {activeLesson.fixesMistakes.join(' · ')}
            </div>
          )}
        </div>

        {/* Tutorial Body Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8 space-y-4">
            {/* Key Takeaways */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#0ECB81]">
                Core Takeaways
              </h3>
              <ul className="space-y-1.5 text-xs text-[#EAECEF]">
                {activeLesson.keyTakeaways.map((tk, i) => (
                  <li key={i} className="flex items-start gap-2 leading-relaxed">
                    <span className="font-mono text-[#0ECB81] mt-0.5">0{i + 1}.</span>
                    <span>{tk}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Step-by-step Walkthrough */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                Step-by-Step Tutorial
              </h3>
              <div className="space-y-3">
                {activeLesson.steps.map((st, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3.5 space-y-1"
                  >
                    <div className="text-xs font-semibold text-[#F8FAFC]">{st.heading}</div>
                    <p className="text-xs text-[#9DA7B5] leading-relaxed">{st.body}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Worked Math / Trade Example */}
            <div className="rounded-xl border border-[#38BDF8]/30 bg-[#0A1118] p-4 space-y-2.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#38BDF8]">
                Worked Example
              </div>
              <div className="text-sm font-semibold text-[#F8FAFC]">
                {activeLesson.workedExample.title}
              </div>
              <div className="rounded-md border border-[#38BDF8]/25 bg-[#06070A] px-3 py-2 font-mono text-xs text-[#BAE6FD]">
                {activeLesson.workedExample.formula}
              </div>
              <ul className="space-y-1 text-xs font-mono text-[#CBD5E1]">
                {activeLesson.workedExample.breakdown.map((line, i) => (
                  <li key={i}>· {line}</li>
                ))}
              </ul>
              <div className="text-xs text-[#0ECB81] font-medium pt-1">
                Result: {activeLesson.workedExample.verdict}
              </div>
            </div>

            {/* Interactive Mastery Quiz */}
            <div className="rounded-xl border border-[#A78BFA]/30 bg-[#0B0E13] p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#C4B5FD]">
                    Knowledge Check Quiz
                  </h3>
                  <p className="text-[11px] text-[#848E9C]">
                    Score 100% to automatically mark this lesson complete
                  </p>
                </div>
                <GraduationCap className="w-4 h-4 text-[#A78BFA]" />
              </div>

              <div className="space-y-4">
                {activeLesson.quiz.map((q, qi) => {
                  const chosen = quizAnswers[q.id];
                  return (
                    <div key={q.id} className="space-y-2">
                      <div className="text-xs font-medium text-[#F8FAFC]">
                        Q{qi + 1}. {q.question}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {q.options.map((opt, oi) => {
                          const isSelected = chosen === oi;
                          const isCorrect = oi === q.correctIndex;
                          let cls =
                            'border-white/[0.08] bg-[#06070A] text-[#CBD5E1] hover:border-white/[0.2]';
                          if (quizSubmitted) {
                            if (isCorrect) {
                              cls = 'border-[#0ECB81]/60 bg-[#0ECB81]/12 text-[#D1FAE5]';
                            } else if (isSelected && !isCorrect) {
                              cls = 'border-[#F6465D]/60 bg-[#F6465D]/12 text-[#FECDD3]';
                            }
                          } else if (isSelected) {
                            cls = 'border-[#A78BFA]/70 bg-[#A78BFA]/15 text-[#F8FAFC]';
                          }
                          return (
                            <button
                              key={oi}
                              type="button"
                              disabled={quizSubmitted}
                              onClick={() =>
                                setQuizAnswers((prev) => ({ ...prev, [q.id]: oi }))
                              }
                              className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer disabled:cursor-default flex items-center justify-between gap-2 ${cls}`}
                            >
                              <span>{opt}</span>
                              {quizSubmitted && isCorrect && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                              )}
                              {quizSubmitted && isSelected && !isCorrect && (
                                <XCircle className="w-3.5 h-3.5 text-[#F6465D] shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {quizSubmitted && (
                        <div className="text-[11px] text-[#9DA7B5] bg-[#06070A] border border-white/[0.06] rounded px-3 py-1.5">
                          <strong className="text-[#F0B90B]">Explanation:</strong> {q.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                {!quizSubmitted ? (
                  <button
                    type="button"
                    disabled={!allAnswered}
                    onClick={() => handleSubmitQuiz(activeLesson)}
                    className="px-4 py-1.5 rounded-md bg-[#A78BFA] hover:bg-[#C4B5FD] disabled:opacity-40 text-[#06070A] text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    Grade Quiz
                  </button>
                ) : (
                  <div className="flex items-center gap-3 text-xs font-mono">
                    <span className="text-[#0ECB81] font-semibold">
                      Score:{' '}
                      {
                        activeLesson.quiz.filter((q) => quizAnswers[q.id] === q.correctIndex)
                          .length
                      }{' '}
                      / {activeLesson.quiz.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setQuizAnswers({});
                        setQuizSubmitted(false);
                      }}
                      className="text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {nextLesson && (
                  <button
                    type="button"
                    onClick={() => openLesson(nextLesson.id)}
                    className="text-xs font-mono text-[#38BDF8] hover:underline cursor-pointer"
                  >
                    Next: {nextLesson.code} →
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right Action Sidebar */}
          <div className="xl:col-span-4 space-y-4">
            <div className="rounded-xl border border-[#F6465D]/30 bg-[#140A0D] p-4 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#F6465D]">
                Common Trap to Avoid
              </div>
              <p className="text-xs text-[#FECDD3] leading-relaxed">{activeLesson.commonTrap}</p>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                Pre-Trade Action Checklist
              </div>
              <ul className="space-y-2 text-xs text-[#CBD5E1]">
                {activeLesson.checklist.map((item, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {activeLesson.practiceModule !== 'journal' && (
              <div className="rounded-xl border border-[#F0B90B]/30 bg-[#0B0E13] p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[#F8FAFC]">Apply Immediately</div>
                <p className="text-[11px] text-[#848E9C]">
                  Test this concept live in your workspace and record your entry & exit reasons in the journal.
                </p>
                <button
                  type="button"
                  onClick={() => onJumpToModule(activeLesson.practiceModule)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  {activeLesson.practiceLabel}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Academy Progress Bar */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-6 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F8FAFC] flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-[#A78BFA]" />
              Academy Mastery Progress
            </span>
            <span className="font-mono tabular-nums text-[#A78BFA] font-semibold">
              {completedCount} / {totalLessons} ({masteryPct}%)
            </span>
          </div>
          <div className="h-2 w-full bg-white/[0.06] overflow-hidden">
            <div className="h-full bg-[#A78BFA] transition-all" style={{ width: `${masteryPct}%` }} />
          </div>
          <div className="text-[11px] text-[#6E7785]">
            12 practical tutorials covering Spot, Futures, Stocks, NSE Kenya, M-Pesa P2P & E.A.T macro releases
          </div>
        </div>
        <div className="lg:col-span-6 grid grid-cols-3 gap-2.5 font-mono tabular-nums text-xs">
          <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
            <div className="font-sans text-[10px] text-[#848E9C]">Completed</div>
            <div className="text-lg font-bold text-[#0ECB81] mt-0.5">{completedCount}</div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
            <div className="font-sans text-[10px] text-[#848E9C]">Perfect Quizzes</div>
            <div className="text-lg font-bold text-[#F0B90B] mt-0.5 flex items-center gap-1">
              {quizzesPassed}
              <Award className="w-3.5 h-3.5 text-[#F0B90B]" />
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
            <div className="font-sans text-[10px] text-[#848E9C]">Saved</div>
            <div className="text-lg font-bold text-[#38BDF8] mt-0.5">
              {progress.bookmarkedIds.length}
            </div>
          </div>
        </div>
      </div>

      {/* Personalized Recommended Lessons From Journal Mistakes */}
      {recommendedLessons.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#F0B90B]">
            <Sparkles className="w-3.5 h-3.5" />
            Recommended Based on Your Repeated Mistakes
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {recommendedLessons.map(({ lesson, reason }) => {
              const done = progress.completedIds.includes(lesson.id);
              return (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => openLesson(lesson.id)}
                  className="text-left rounded-xl border border-[#F0B90B]/30 bg-[#141108] hover:border-[#F0B90B]/60 p-3.5 transition-colors cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[10px] font-mono">
                    <span className="text-[#F0B90B]">{lesson.code} · {lesson.durationMin}m</span>
                    {done && <span className="text-[#0ECB81]">DONE</span>}
                  </div>
                  <div className="text-xs font-semibold text-[#F8FAFC] leading-snug">
                    {lesson.title}
                  </div>
                  <div className="text-[11px] font-mono text-[#FDA4AF]">{reason}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Track Filters */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setTrackFilter('ALL')}
            className={`px-2.5 py-1 rounded border cursor-pointer ${
              trackFilter === 'ALL'
                ? 'border-[#A78BFA]/60 bg-[#A78BFA]/15 text-[#E9D5FF]'
                : 'border-white/[0.07] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
            }`}
          >
            All ({TRADING_LESSONS.length})
          </button>
          {LESSON_TRACKS.map((tr) => (
            <button
              key={tr}
              type="button"
              onClick={() => setTrackFilter(tr)}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                trackFilter === tr
                  ? 'border-[#A78BFA]/60 bg-[#A78BFA]/15 text-[#E9D5FF]'
                  : 'border-white/[0.07] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {tr}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setTrackFilter('SAVED')}
            className={`px-2.5 py-1 rounded border cursor-pointer ${
              trackFilter === 'SAVED'
                ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#FEF3C7]'
                : 'border-white/[0.07] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
            }`}
          >
            Saved ({progress.bookmarkedIds.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lessons…"
              className="pl-8 pr-3 py-1.5 w-40 bg-[#06070A] border border-white/[0.08] rounded-md text-xs text-[#EAECEF]"
            />
          </div>
          <select
            aria-label="Filter by level"
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value as 'ALL' | LessonLevel)}
            className="bg-[#06070A] border border-white/[0.08] rounded-md px-2.5 py-1.5 text-xs text-[#EAECEF]"
          >
            <option value="ALL">All Levels</option>
            <option value="Beginner">Beginner</option>
            <option value="Intermediate">Intermediate</option>
            <option value="Advanced">Advanced</option>
          </select>
        </div>
      </div>

      {/* Lesson Grid */}
      {filteredLessons.length === 0 ? (
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-8 text-center text-xs text-[#848E9C]">
          No lessons match your current filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredLessons.map((lesson) => {
            const done = progress.completedIds.includes(lesson.id);
            const saved = progress.bookmarkedIds.includes(lesson.id);
            const score = progress.quizScores[lesson.id];
            return (
              <article
                key={lesson.id}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  done
                    ? 'border-[#0ECB81]/30 bg-[#0A110E]'
                    : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.16]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded-sm bg-white/[0.06] text-[#EAECEF]">
                        {lesson.code}
                      </span>
                      <span
                        className={
                          lesson.level === 'Beginner'
                            ? 'text-[#0ECB81]'
                            : lesson.level === 'Intermediate'
                              ? 'text-[#F0B90B]'
                              : 'text-[#F6465D]'
                        }
                      >
                        {lesson.level}
                      </span>
                      <span className="text-[#6E7785]">· {lesson.durationMin}m</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBookmark(lesson.id)}
                      aria-label={saved ? 'Remove bookmark' : 'Bookmark lesson'}
                      className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer"
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${saved ? 'text-[#F0B90B] fill-[#F0B90B]' : ''}`} />
                    </button>
                  </div>

                  <div className="text-[10px] font-mono uppercase text-[#38BDF8]">
                    {lesson.track}
                  </div>
                  <h4 className="text-sm font-semibold text-[#F8FAFC] leading-snug">
                    {lesson.title}
                  </h4>
                  <p className="text-xs text-[#9DA7B5] leading-relaxed">{lesson.summary}</p>
                </div>

                <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
                  <span className="font-mono text-[#6E7785]">
                    {done ? (
                      <span className="text-[#0ECB81] inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Completed
                      </span>
                    ) : score ? (
                      `Quiz ${score.correct}/${score.total}`
                    ) : (
                      `${lesson.quiz.length} quiz Q${lesson.quiz.length === 1 ? '' : 's'}`
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => openLesson(lesson.id)}
                    className="inline-flex items-center gap-1 font-mono font-medium text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    {done ? 'Review' : 'Start Lesson'} →
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quick Reference Cheatsheets: R:R Matrix & E.A.T Market Sessions */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.07]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Risk:Reward vs Breakeven Win Rate Matrix
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              Expected R-multiple per trade across win rates (before fees)
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead className="border-b border-white/[0.06] text-[10px] uppercase text-[#6E7785] bg-[#080A0F]">
                <tr>
                  <th className="px-4 py-2">R : R</th>
                  <th className="px-3 py-2 text-right">Breakeven WR</th>
                  <th className="px-3 py-2 text-right">@ 40% WR</th>
                  <th className="px-3 py-2 text-right">@ 50% WR</th>
                  <th className="px-4 py-2 text-right">@ 60% WR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {RR_BREAKEVEN_MATRIX.map((row) => (
                  <tr key={row.rrLabel} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2 font-semibold text-[#F8FAFC]">{row.rrLabel}</td>
                    <td className="px-3 py-2 text-right text-[#38BDF8]">
                      {row.breakevenWrPct.toFixed(1)}%
                    </td>
                    <td
                      className={`px-3 py-2 text-right ${
                        row.evAt40Wr.startsWith('+')
                          ? 'text-[#0ECB81]'
                          : row.evAt40Wr.startsWith('-')
                            ? 'text-[#F6465D]'
                            : 'text-[#848E9C]'
                      }`}
                    >
                      {row.evAt40Wr}
                    </td>
                    <td
                      className={`px-3 py-2 text-right ${
                        row.evAt50Wr.startsWith('+') ? 'text-[#0ECB81]' : 'text-[#848E9C]'
                      }`}
                    >
                      {row.evAt50Wr}
                    </td>
                    <td className="px-4 py-2 text-right text-[#0ECB81] font-semibold">
                      {row.evAt60Wr}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Global & NSE Trading Sessions (E.A.T · UTC+3)
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              Plan high-probability entries around peak liquidity windows in Nairobi time
            </p>
          </div>
          <div className="space-y-2.5">
            {EAT_SESSION_GUIDE.map((s) => {
              const leftPct = (s.startHour / 24) * 100;
              const widthPct = ((s.endHour - s.startHour) / 24) * 100;
              return (
                <div key={s.session} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[#EAECEF]">{s.session}</span>
                    <span className="font-mono tabular-nums text-[#9DA7B5]">{s.eatHours}</span>
                  </div>
                  <div className="h-2 w-full bg-white/[0.05] relative overflow-hidden">
                    <div
                      className="h-full absolute top-0"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        backgroundColor: s.color,
                        opacity: 0.85,
                      }}
                    />
                  </div>
                  <div className="text-[10px] text-[#6E7785]">{s.bestFor}</div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-[9px] font-mono text-[#4B5563] pt-1 border-t border-white/[0.05]">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>24:00 EAT</span>
          </div>
        </div>
      </div>
    </div>
  );
};
