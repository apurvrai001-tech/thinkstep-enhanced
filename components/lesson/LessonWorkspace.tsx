'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import BrandMark from '@/components/brand/BrandMark'
import Whiteboard from '@/components/lesson/Whiteboard'
import { boardActionsForReply } from '@/lib/board/tutor-actions'
import { initialBoardActions, type BoardAction } from '@/lib/board/types'
import { providerHeaders, type CredentialMode } from '@/lib/provider-headers'
import type { StartResponse, SubmitResponse } from '@/lib/server/tutor-service'
import { exercise } from '@/lib/tutoring/exercise'
import type { LearningSummary, TutoringAction } from '@/lib/tutoring/types'

type Message = {
  id: number
  role: 'tutor' | 'learner'
  text: string
}

type RunProjection = StartResponse['response'] | SubmitResponse['response']
type WorkedSolutionAction = Extract<TutoringAction, { kind: 'worked_solution' }>

type ApiErrorState = {
  code: string
  message: string
  retryable: boolean
}

type LessonWorkspaceProps = {
  credentialMode: CredentialMode
  apiKey: string
  verified: boolean
  onDisconnectKey: () => void
  onReplayOnboarding: () => void
}

const MAX_SUBMISSION_LENGTH = 3000

const initialMessage: Message = {
  id: 1,
  role: 'tutor',
  text: 'Let’s find 31 together. Give initial low/high, each middle index and element, boundary updates, final index and number of middle elements inspected.',
}

const MicIcon = ({ filled = false }: { filled?: boolean }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none">
    <rect
      x="8"
      y="3"
      width="8"
      height="12"
      rx="4"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
    />
    <path
      d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
)

const SoundIcon = ({ muted }: { muted: boolean }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none">
    <path
      d="M4 10v4h4l5 4V6l-5 4H4Z"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
    />
    {muted ? (
      <path d="m17 10 4 4m0-4-4 4" stroke="currentColor" strokeWidth="1.7" />
    ) : (
      <path
        d="M17 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    )}
  </svg>
)

const MoreIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </svg>
)

export default function LessonWorkspace({
  credentialMode,
  apiKey,
  verified,
  onDisconnectKey,
  onReplayOnboarding,
}: LessonWorkspaceProps) {
  const [messages, setMessages] = useState<Message[]>([initialMessage])
  const [input, setInput] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [projection, setProjection] = useState<RunProjection | null>(null)
  const [visibleExercise, setVisibleExercise] = useState<{
    values: readonly number[]
    target: number
    prompt: string
  }>(exercise)
  const [boardActions, setBoardActions] = useState<BoardAction[]>(initialBoardActions)
  const [isListening, setIsListening] = useState(false)
  const [isStarting, setIsStarting] = useState(true)
  const [isLoading, setIsLoading] = useState(false)
  const [isTutorDrawing, setIsTutorDrawing] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [summary, setSummary] = useState<LearningSummary | null>(null)
  const [workedSolution, setWorkedSolution] = useState<WorkedSolutionAction | null>(null)
  const [providerFallback, setProviderFallback] = useState(false)
  const [requestError, setRequestError] = useState<ApiErrorState | null>(null)
  const [resetSignal, setResetSignal] = useState(0)
  const [replaySignal, setReplaySignal] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [transcriptOpen, setTranscriptOpen] = useState(false)
  const [isDesktop, setIsDesktop] = useState(true)

  const recognitionRef = useRef<NomiSpeechRecognition | null>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const activeRequestRef = useRef<AbortController | null>(null)
  const runGenerationRef = useRef(0)
  const messageIdRef = useRef(2)
  const settingsTriggerRef = useRef<HTMLButtonElement>(null)
  const settingsDialogRef = useRef<HTMLElement>(null)
  const conversationTriggerRef = useRef<HTMLButtonElement>(null)
  const closeConversationRef = useRef<HTMLButtonElement>(null)
  const submittingRef = useRef(false)

  const ended = projection?.status === 'completed'
  const submissionCount = projection?.submissionCount ?? 0
  const remainingSubmissions = projection?.remainingSubmissions ?? 3
  const remainingHints = projection?.remainingHints ?? 2

  useEffect(() => {
    threadRef.current?.scrollTo({
      top: threadRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages, summary, workedSolution, requestError])

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)")
    const sync = () => setIsDesktop(mq.matches)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])

  useEffect(() => {
    if (isDesktop || !transcriptOpen) return
    closeConversationRef.current?.focus()
    const trigger = conversationTriggerRef.current
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTranscriptOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("keydown", onKey)
      trigger?.focus()
    }
  }, [isDesktop, transcriptOpen])

  useEffect(() => {
    if (!settingsOpen) return
    const dialog = settingsDialogRef.current
    const trigger = settingsTriggerRef.current
    const focusableSelector =
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])
    focusable()[0]?.focus()

    const handleDialogKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSettingsOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const elements = focusable()
      const first = elements[0]
      const last = elements.at(-1)
      if (!first || !last) return
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', handleDialogKeys)
    return () => {
      window.removeEventListener('keydown', handleDialogKeys)
      trigger?.focus()
    }
  }, [settingsOpen])

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setIsSpeaking(false)
  }, [])

  const speak = useCallback(
    (text: string) => {
      if (isMuted || typeof window === 'undefined' || !('speechSynthesis' in window)) return
      window.speechSynthesis.cancel()
      setIsSpeaking(true)
      const utterance = new SpeechSynthesisUtterance(text)
      const voices = window.speechSynthesis.getVoices()
      utterance.voice =
        voices.find(
          (voice) =>
            voice.lang.startsWith('en') &&
            /samantha|aria|ava|jenny|google.*english|zira/i.test(voice.name),
        ) ??
        voices.find((voice) => voice.lang.startsWith('en')) ??
        null
      utterance.rate = 1.01
      utterance.pitch = 1
      utterance.onend = () => setIsSpeaking(false)
      utterance.onerror = () => setIsSpeaking(false)
      window.speechSynthesis.speak(utterance)
    },
    [isMuted],
  )

  const initializeRun = useCallback(
    async (announcePrompt: boolean) => {
      stopSpeaking()
      activeRequestRef.current?.abort()
      const controller = new AbortController()
      activeRequestRef.current = controller
      runGenerationRef.current += 1
      const generation = runGenerationRef.current

      setIsStarting(true)
      submittingRef.current = false
      setIsLoading(false)
      setRequestError(null)
      setToken(null)
      setProjection(null)
      setMessages([initialMessage])
      setInput('')
      setBoardActions(initialBoardActions)
      setSummary(null)
      setWorkedSolution(null)
      setProviderFallback(false)
      setResetSignal((signal) => signal + 1)

      try {
        const response = await fetch('/api/tutor/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: controller.signal,
        })
        const data = (await response.json()) as StartResponse & {
          error?: { code?: string; message?: string; retryable?: boolean }
        }
        if (generation !== runGenerationRef.current) return
        if (!response.ok || !data.token || !data.response) {
          setRequestError({
            code: data.error?.code ?? 'start_failed',
            message:
              data.error?.message ?? 'Could not start a new tutoring run. Please try again.',
            retryable: data.error?.retryable ?? true,
          })
          return
        }
        setToken(data.token)
        setProjection(data.response)
        if (data.exercise) setVisibleExercise(data.exercise)
        if (announcePrompt) speak(initialMessage.text)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        if (generation !== runGenerationRef.current) return
        setRequestError({
          code: 'network_unavailable',
          message: 'Could not reach the tutoring server to start this run.',
          retryable: true,
        })
      } finally {
        if (generation === runGenerationRef.current) {
          setIsStarting(false)
        }
      }
    },
    [speak, stopSpeaking],
  )

  useEffect(() => {
    const controller = new AbortController()
    activeRequestRef.current = controller
    const generation = ++runGenerationRef.current

    void fetch("/api/tutor/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json()) as StartResponse & {
          error?: { code?: string; message?: string; retryable?: boolean }
        }
        if (generation !== runGenerationRef.current) return
        if (!response.ok || !data.token || !data.response) {
          setRequestError({
            code: data.error?.code ?? "start_failed",
            message: data.error?.message ?? "Could not start a new tutoring run. Please try again.",
            retryable: data.error?.retryable ?? true,
          })
          return
        }
        setToken(data.token)
        setProjection(data.response)
        if (data.exercise) setVisibleExercise(data.exercise)
        speak(initialMessage.text)
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        if (generation !== runGenerationRef.current) return
        setRequestError({
          code: "network_unavailable",
          message: "Could not reach the tutoring server to start this run.",
          retryable: true,
        })
      })
      .finally(() => {
        if (generation === runGenerationRef.current) setIsStarting(false)
      })

    return () => {
      runGenerationRef.current += 1
      controller.abort()
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [speak])

  const submit = useCallback(
    async (text: string, showSolution = false) => {
      if (submittingRef.current || isStarting || isLoading || isTutorDrawing || ended || !token) return

      const generation = runGenerationRef.current
      if (!showSolution && text.length > MAX_SUBMISSION_LENGTH) {
        setRequestError({
          code: 'too_long',
          message: `Keep your reasoning under ${MAX_SUBMISSION_LENGTH} characters.`,
          retryable: false,
        })
        return
      }

      const learnerDisplayText = showSolution
        ? 'Show me the solution'
        : text.trim() || '(empty submission)'
      const learnerMessage: Message = {
        id: messageIdRef.current++,
        role: 'learner',
        text: learnerDisplayText,
      }

      setRequestError(null)
      setMessages((current) => [...current, learnerMessage])
      submittingRef.current = true
      setIsLoading(true)

      const controller = new AbortController()
      activeRequestRef.current = controller

      try {
        const response = await fetch('/api/tutor/submit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...providerHeaders(credentialMode, apiKey),
          },
          body: JSON.stringify({
            token,
            submission: showSolution
              ? { kind: 'show_solution' }
              : { kind: 'message', text },
          }),
          signal: controller.signal,
        })

        const payload = (await response.json()) as SubmitResponse & {
          error?: { code?: string; message?: string; retryable?: boolean; attemptConsumed?: boolean }
        }

        if (generation !== runGenerationRef.current) return

        if (!response.ok) {
          setMessages((current) => current.filter((item) => item.id !== learnerMessage.id))
          setRequestError({
            code: payload.error?.code ?? 'request_failed',
            message:
              payload.error?.message ??
              'Could not complete this submission. Your token and draft were preserved.',
            retryable: payload.error?.retryable ?? true,
          })
          return
        }

        setToken(payload.token)
        setProjection(payload.response)
        if (!showSolution) setInput('')
        setProviderFallback(payload.source.fallback)

        const action = payload.response.action
        const nextBoardActions = boardActionsForReply(
          action,
          payload.response.workedSolutionAuthorized,
        )
        if (nextBoardActions.length > 0) {
          setBoardActions((current) => [...current, ...nextBoardActions])
        }

        if (action.kind === 'worked_solution' && payload.response.workedSolutionAuthorized) {
          setWorkedSolution(action)
          setSummary(action.summary)
        } else if (action.kind === 'summary') {
          setSummary(action.summary)
        }

        const tutorMessage: Message = {
          id: messageIdRef.current++,
          role: 'tutor',
          text: payload.guidance,
        }
        setMessages((current) => [...current, tutorMessage])
        speak(payload.guidance)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        if (generation !== runGenerationRef.current) return
        setMessages((current) => current.filter((item) => item.id !== learnerMessage.id))
        setRequestError({
          code: 'network_unavailable',
          message:
            'Could not reach the tutoring server. Your run token, counters, and draft were preserved.',
          retryable: true,
        })
      } finally {
        submittingRef.current = false
        if (generation === runGenerationRef.current) {
          setIsLoading(false)
        }
      }
    },
    [
      apiKey,
      credentialMode,
      ended,
      isLoading,
      isStarting,
      isTutorDrawing,
      speak,
      token,
    ],
  )

  const handleDrawingChange = useCallback((drawing: boolean) => {
    setIsTutorDrawing(drawing)
  }, [])

  const toggleListening = () => {
    if (isListening) {
      recognitionRef.current?.stop()
      setIsListening(false)
      return
    }
    if (isSpeaking) stopSpeaking()
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) {
      setMessages((current) => [
        ...current,
        {
          id: messageIdRef.current++,
          role: 'tutor',
          text: 'Voice input is unavailable in this browser. Type your reasoning below instead.',
        },
      ])
      return
    }
    const recognition = new Recognition()
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = 'en-US'
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? '')
        .join(' ')
        .trim()
      setInput(transcript.slice(0, MAX_SUBMISSION_LENGTH))
    }
    recognition.onend = () => setIsListening(false)
    recognition.onerror = () => setIsListening(false)
    recognitionRef.current = recognition
    recognition.start()
    setIsListening(true)
  }

  const startNewRun = () => {
    void initializeRun(true)
  }

  return (
    <main className="min-h-dvh overflow-x-hidden bg-night-950 p-2 text-cream sm:p-4">
      <div className="mx-auto flex min-h-[calc(100dvh-1rem)] max-w-[1540px] flex-col overflow-hidden rounded-[28px] border border-white/10 bg-night-900 shadow-[0_35px_100px_rgba(0,0,0,.55)] sm:min-h-[calc(100dvh-2rem)]">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/8 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark className="size-8 shrink-0 text-sun" title="Nomi" />
            <div className="min-w-0">
              <p className="font-display text-[15px] font-semibold tracking-[-0.025em]">Nomi</p>
              <p className="truncate text-[10px] font-medium uppercase tracking-[0.15em] text-white/38">
                Binary Search · Target {visibleExercise.target}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 rounded-full bg-white/[0.045] px-3 py-2 text-[11px] text-white/52 sm:flex">
              <span className="size-1.5 rounded-full bg-cyan" />
              <span className="tabular-nums">
                {ended ? 'Run complete' : `Turn ${Math.min(submissionCount + 1, 3)} of 3`}
              </span>
            </div>
            <button
              type="button"
              aria-label={isMuted ? 'Turn tutor voice on' : 'Mute tutor voice'}
              onClick={() => {
                if (!isMuted) stopSpeaking()
                setIsMuted((muted) => !muted)
              }}
              className="grid size-10 place-items-center rounded-full text-white/48 transition-colors hover:bg-white/6 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan"
            >
              <SoundIcon muted={isMuted} />
            </button>
            <button
              ref={settingsTriggerRef}
              type="button"
              aria-label="Open settings"
              onClick={() => setSettingsOpen(true)}
              className="grid size-10 place-items-center rounded-full text-white/48 transition-colors hover:bg-white/6 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan"
            >
              <MoreIcon />
            </button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[260px_minmax(430px,1fr)_330px] xl:grid-cols-[290px_minmax(520px,1fr)_360px]">
          <aside className="grid gap-3 border-b border-white/8 p-3 lg:grid-rows-[auto_1fr] lg:border-r lg:border-b-0 lg:p-4">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              <div className="rounded-[18px] border border-white/8 bg-white/[0.035] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-sm font-medium">The idea</p>
                  <span className="rounded-full bg-white/6 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-white/42">
                    Concept
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-4 text-white/50">
                  Discard half after every comparison.
                </p>
              </div>
              <div className="rounded-[18px] border border-white/8 bg-white/[0.035] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-sm font-medium">Your task</p>
                  <span className="rounded-full bg-cyan/12 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-cyan">
                    Target {visibleExercise.target}
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-[10px] text-white/70">
                  [{visibleExercise.values.join(', ')}]
                </p>
                <p className="mt-1.5 text-[11px] leading-4 text-white/50">
                  {visibleExercise.prompt}
                </p>
              </div>
            </div>

            <div className="relative hidden min-h-[360px] flex-col justify-between overflow-hidden rounded-[26px] bg-sun p-5 text-night-950 lg:flex">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-10 size-44 rounded-full bg-white/25 blur-xl"
              />
              <div className="relative z-10 flex items-center justify-between">
                <div className="grid size-12 place-items-center rounded-2xl bg-night-950 text-sun shadow-md">
                  <BrandMark className="size-7" />
                </div>
                <span className="rounded-full border border-night-950/15 bg-night-950/8 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.14em] text-night-950/75">
                  {credentialMode === 'personal' ? 'Personal Key' : 'Default Gemini'}
                </span>
              </div>
              <div className="relative z-10">
                <div className="flex items-center gap-2">
                  <span
                    className={`size-2 rounded-full ${isListening ? 'animate-pulse bg-red-500' : isSpeaking || isTutorDrawing || isLoading || isStarting ? 'animate-pulse bg-blue-600' : 'bg-night-950'}`}
                  />
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.17em]">
                    {isStarting
                      ? 'Preparing run'
                      : isListening
                        ? 'Listening'
                        : isSpeaking && isTutorDrawing
                          ? 'Speaking + drawing'
                          : isSpeaking
                            ? 'Speaking'
                            : isTutorDrawing
                              ? 'Drawing'
                              : isLoading
                                ? 'Thinking'
                                : ended
                                  ? 'Run complete'
                                  : 'Tutor'}
                  </p>
                </div>
                {isSpeaking && (
                  <div className="mt-2 flex h-4 items-end gap-1" aria-hidden="true">
                    {[0, 1, 2, 3, 4].map((bar) => (
                      <span
                        key={bar}
                        className="animate-voice-wave w-1 rounded-full bg-night-950/65"
                        style={{ animationDelay: `${bar * 90}ms` }}
                      />
                    ))}
                  </div>
                )}
                <p className="mt-2 font-display text-[22px] font-medium leading-[1.08] tracking-[-0.04em]">
                  {isStarting
                    ? 'Setting up your Binary Search run.'
                    : isListening
                      ? 'Go ahead—I’m listening.'
                      : isSpeaking
                        ? 'Interrupt me anytime to answer.'
                        : isTutorDrawing
                          ? 'Watch how the search range changes.'
                          : isLoading
                            ? 'I’m checking your reasoning.'
                            : ended
                              ? 'Review your summary or start fresh.'
                              : 'Say or write the steps you take.'}
                </p>
              </div>
            </div>
          </aside>

          <section className="flex min-h-[560px] min-w-0 flex-col border-b border-white/8 bg-[#141512] p-3 sm:p-4 lg:min-h-0 lg:border-r lg:border-b-0">
            <div className="mb-3 flex items-center justify-between px-1">
              <div>
                <p className="font-display text-sm font-semibold">Shared whiteboard</p>
                <p className="mt-0.5 text-[10px] text-white/36">
                  {isTutorDrawing
                    ? 'Nomi is sketching the next step…'
                    : 'Nomi draws in blue. Your markers stay editable.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isTutorDrawing}
                  onClick={() => setReplaySignal((signal) => signal + 1)}
                  className="rounded-full border border-white/10 px-3 py-2 text-[10px] font-semibold text-white/55 transition-colors hover:border-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan disabled:cursor-wait disabled:opacity-35"
                >
                  Replay Nomi’s ink
                </button>
                <button
                  ref={conversationTriggerRef}
                  type="button"
                  aria-expanded={transcriptOpen}
                  aria-controls="conversation-panel"
                  onClick={() => setTranscriptOpen(true)}
                  className="rounded-full border border-white/10 px-3 py-2 text-[10px] font-semibold text-white/55 lg:hidden"
                >
                  Open conversation
                </button>
              </div>
            </div>
            <Whiteboard
              key={resetSignal}
              actions={boardActions}
              resetSignal={resetSignal}
              replaySignal={replaySignal}
              onDrawingChange={handleDrawingChange}
            />
          </section>

          <section
            id="conversation-panel"
            aria-label="Conversation"
            inert={!isDesktop && !transcriptOpen}
            className={`fixed inset-x-2 bottom-2 z-30 flex max-h-[78dvh] flex-col overflow-hidden rounded-[26px] border border-white/10 bg-[#1b1c19] shadow-2xl transition-transform duration-300 lg:static lg:z-auto lg:max-h-none lg:rounded-none lg:border-0 lg:shadow-none ${
              transcriptOpen ? 'translate-y-0' : 'translate-y-[110%] lg:translate-y-0'
            }`}
          >
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/8 px-4">
              <div>
                <p className="font-display text-xs font-semibold">Conversation</p>
                <p className="mt-0.5 text-[9px] text-white/40">
                  {ended
                    ? 'Run complete'
                    : isStarting
                      ? 'Starting run…'
                      : isListening
                        ? 'Listening live…'
                        : isSpeaking
                          ? 'Nomi is speaking · tap the mic to interrupt'
                          : `${remainingSubmissions} turns left · ${remainingHints} hints left`}
                </p>
              </div>
              <button
                ref={closeConversationRef}
                type="button"
                onClick={() => setTranscriptOpen(false)}
                className="rounded-full px-3 py-2 text-[10px] font-semibold text-white/48 lg:hidden"
              >
                Close
              </button>
            </div>

            <div
              ref={threadRef}
              aria-live="polite"
              className="hide-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
            >
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`animate-enter flex ${
                    message.role === 'learner' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[91%] rounded-[18px] px-3.5 py-3 text-[12px] leading-[1.65] text-pretty ${
                      message.role === 'learner'
                        ? 'rounded-br-[5px] bg-cyan text-night-950'
                        : 'rounded-bl-[5px] bg-white/[0.075] text-white/82'
                    }`}
                  >
                    {message.role === 'tutor' && (
                      <p className="mb-1 text-[8px] font-extrabold uppercase tracking-[0.15em] text-sun">
                        Nomi
                      </p>
                    )}
                    {message.text}
                  </div>
                </div>
              ))}
              {(isLoading || isStarting) && (
                <div className="flex items-center gap-1.5 px-2 py-3 text-white/30">
                  <span className="size-1.5 animate-pulse rounded-full bg-sun" />
                  <span className="size-1.5 animate-pulse rounded-full bg-sun [animation-delay:150ms]" />
                  <span className="size-1.5 animate-pulse rounded-full bg-sun [animation-delay:300ms]" />
                </div>
              )}

              {workedSolution && projection?.workedSolutionAuthorized && (
                <div className="animate-enter mt-1 rounded-[20px] border border-cyan/25 bg-cyan/[0.06] p-4">
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-cyan">
                    Worked Solution
                  </p>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-[11px] tabular-nums">
                      <thead>
                        <tr className="border-b border-white/10 text-[9px] uppercase tracking-[0.08em] text-white/45">
                          <th className="py-1.5 pr-2">Step</th>
                          <th className="py-1.5 pr-2">Low</th>
                          <th className="py-1.5 pr-2">High</th>
                          <th className="py-1.5 pr-2">Mid</th>
                          <th className="py-1.5 pr-2">Val</th>
                          <th className="py-1.5">Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workedSolution.trace.map((row) => (
                          <tr key={row.step} className="border-b border-white/6 text-white/82">
                            <td className="py-1.5 pr-2">{row.step}</td>
                            <td className="py-1.5 pr-2">{row.low}</td>
                            <td className="py-1.5 pr-2">{row.high}</td>
                            <td className="py-1.5 pr-2">{row.mid}</td>
                            <td className="py-1.5 pr-2">{row.value}</td>
                            <td className="py-1.5">{row.decision}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-3 text-[11px] font-semibold text-white/80">
                    Final index {workedSolution.result.index} ·{' '}
                    {workedSolution.result.inspectedElements} middle elements inspected
                  </p>
                </div>
              )}

              {summary && projection?.summaryRequired && (
                <div className="animate-enter mt-2 rounded-[20px] border border-sun/18 bg-sun/[0.07] p-4">
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-sun">
                    Understanding
                  </p>
                  <h2 className="mt-2 font-display text-lg font-semibold tracking-[-0.035em]">
                    {summary.label}
                  </h2>
                  <p className="mt-2 text-[11px] leading-5 text-white/64">{summary.explanation}</p>
                  <div className="mt-4 border-t border-sun/12 pt-3">
                    <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-white/40">
                      Next step
                    </p>
                    <p className="mt-1.5 text-[11px] leading-5 text-white/80">{summary.nextStep}</p>
                  </div>
                  <button
                    type="button"
                    onClick={startNewRun}
                    className="mt-4 min-h-11 w-full rounded-full bg-sun px-4 text-xs font-bold text-night-950 transition-colors hover:bg-[#ffe58a] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-sun"
                  >
                    Start New Run
                  </button>
                </div>
              )}
            </div>

            {!ended && (
              <div className="shrink-0 border-t border-white/8 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <div className="mb-2 flex items-center justify-between px-2">
                  <span className="text-[9px] text-white/42 tabular-nums">
                    {remainingSubmissions} {remainingSubmissions === 1 ? 'turn' : 'turns'} left ·{' '}
                    {remainingHints} {remainingHints === 1 ? 'hint' : 'hints'} left
                  </span>
                  <button
                    type="button"
                    disabled={isStarting || isLoading || isTutorDrawing || !token}
                    onClick={() => void submit('', true)}
                    className="text-[9px] font-semibold text-white/48 underline decoration-white/15 underline-offset-3 transition-colors hover:text-white disabled:opacity-30"
                  >
                    Show solution
                  </button>
                </div>

                {requestError && (
                  <div
                    role="alert"
                    className="mb-2 rounded-xl border border-[#d9473f]/30 bg-[#d9473f]/12 px-3 py-2 text-[10px] leading-4 text-[#ffb4a8]"
                  >
                    <p>{requestError.message}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(requestError.code === 'expired_token' ||
                        requestError.code === 'invalid_token' ||
                        requestError.code === 'run_completed' ||
                        requestError.code === 'start_failed' ||
                        !token) && (
                        <button
                          type="button"
                          onClick={startNewRun}
                          className="rounded-full bg-sun px-2.5 py-1 text-[10px] font-bold text-night-950"
                        >
                          Start New Run
                        </button>
                      )}
                      {requestError.code === 'invalid_key' && (
                        <button
                          type="button"
                          onClick={onDisconnectKey}
                          className="rounded-full border border-white/20 px-2.5 py-1 text-[10px] font-semibold text-white"
                        >
                          Change Gemini Key
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {providerFallback && (
                  <p className="mb-2 rounded-lg bg-[#d9473f]/10 px-2.5 py-1.5 text-[9px] leading-4 text-[#ffad9f]">
                    Gemini guidance fell back to the concept-grounded rule-based response.
                  </p>
                )}

                <div className="flex items-end gap-2 rounded-[19px] bg-white/[0.075] p-1.5 focus-within:ring-1 focus-within:ring-cyan/45">
                  <textarea
                    value={input}
                    disabled={isStarting || isLoading || isTutorDrawing || !token}
                    maxLength={MAX_SUBMISSION_LENGTH}
                    rows={1}
                    name="learner-answer"
                    aria-label="Your reasoning"
                    placeholder={isListening ? 'Listening…' : 'Say or type your reasoning…'}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        if (input.trim()) void submit(input)
                      }
                    }}
                    className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3 py-3 text-[11px] text-white placeholder:text-white/25 disabled:opacity-45"
                  />
                  <button
                    type="button"
                    disabled={isStarting || isLoading || (isTutorDrawing && !isSpeaking) || !token}
                    onClick={toggleListening}
                    aria-label={
                      isListening
                        ? 'Stop listening'
                        : isSpeaking
                          ? 'Interrupt Nomi and answer'
                          : 'Answer with voice'
                    }
                    className={`grid size-11 shrink-0 place-items-center rounded-full transition-[background-color,color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan ${
                      isListening
                        ? 'animate-listen bg-cyan text-night-950'
                        : 'bg-cream text-night-950 hover:bg-sun'
                    } disabled:cursor-not-allowed disabled:opacity-35`}
                  >
                    <MicIcon filled={isListening} />
                  </button>
                </div>
                {input.trim() && (
                  <button
                    type="button"
                    disabled={isStarting || isLoading || isTutorDrawing || !token}
                    onClick={() => void submit(input)}
                    className="mt-2 min-h-9 w-full rounded-full bg-cyan text-[10px] font-bold text-night-950 transition-colors hover:bg-[#a8e7f0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan disabled:opacity-40"
                  >
                    Send This Reasoning
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {settingsOpen && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 grid place-items-center overscroll-contain bg-black/65 p-4 backdrop-blur-sm"
        >
          <section
            ref={settingsDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            className="w-full max-w-sm rounded-[26px] border border-white/10 bg-night-800 p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 id="settings-title" className="font-display text-lg font-semibold">
                Settings
              </h2>
              <button
                type="button"
                aria-label="Close settings"
                onClick={() => setSettingsOpen(false)}
                className="grid size-9 place-items-center rounded-full bg-white/5 text-white/48 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan"
              >
                ×
              </button>
            </div>
            <div className="mt-5 rounded-2xl bg-white/[0.04] p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">
                  {credentialMode === 'personal'
                    ? verified
                      ? 'Personal Gemini key connected'
                      : 'Personal Gemini key (unverified)'
                    : verified
                      ? 'Default Gemini connected'
                      : 'Default server Gemini'}
                </p>
                <span
                  className={`size-2 rounded-full ${verified ? 'bg-[#7ee2aa]' : 'bg-sun'}`}
                />
              </div>
              <p className="mt-2 text-xs leading-5 text-white/48">
                {credentialMode === 'personal'
                  ? 'Your personal key is kept only in browser memory for this tab and never persisted.'
                  : 'Requests use the server-side Gemini credential with no key stored in the browser.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onDisconnectKey}
              className="mt-4 min-h-11 w-full rounded-full border border-[#d9473f]/30 text-xs font-bold text-[#ff9d8f] transition-colors hover:bg-[#d9473f]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9d8f]"
            >
              Switch Credential or Update Key
            </button>
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false)
                startNewRun()
              }}
              className="mt-2 min-h-11 w-full rounded-full border border-white/12 text-xs font-semibold text-white/75 transition-colors hover:border-white/25 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Start New Run
            </button>
            <button
              type="button"
              onClick={onReplayOnboarding}
              className="mt-2 min-h-11 w-full rounded-full text-xs font-semibold text-white/48 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Replay Onboarding
            </button>
          </section>
        </div>
      )}
    </main>
  )
}
