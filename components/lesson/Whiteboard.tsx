'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { drawStrokeText } from '@/lib/board/stroke-text'
import type { BoardAction, BoardColor, LearnerStroke, Point } from '@/lib/board/types'

type Tool = 'pen' | 'eraser'

type WhiteboardProps = {
  actions: BoardAction[]
  resetSignal: number
  replaySignal: number
  onDrawingChange?: (isDrawing: boolean) => void
}

const values = [3, 8, 12, 17, 23, 31, 38, 42, 56]
const colorMap: Record<BoardColor, string> = {
  ink: '#15202b',
  blue: '#2463eb',
  red: '#d9473f',
  green: '#21875a',
}

const Icon = ({ name }: { name: 'pen' | 'eraser' | 'undo' | 'redo' | 'clear' }) => {
  const paths = {
    pen: 'm4 20 4.5-1 10-10-3.5-3.5-10 10L4 20Zm9.5-13 3.5 3.5',
    eraser: 'm7 17-3-3 8.5-8.5a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L13 17H7Zm5-10 5 5M9 20h11',
    undo: 'M9 7 4 12l5 5M5 12h8a6 6 0 0 1 6 6',
    redo: 'm15 7 5 5-5 5m4-5h-8a6 6 0 0 0-6 6',
    clear: 'M5 7h14M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5',
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px]" fill="none">
      <path
        d={paths[name]}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

const setupCanvas = (canvas: HTMLCanvasElement) => {
  const parent = canvas.parentElement
  if (!parent) return null
  const ratio = window.devicePixelRatio || 1
  const width = parent.clientWidth
  const height = parent.clientHeight
  const pixelWidth = Math.round(width * ratio)
  const pixelHeight = Math.round(height * ratio)
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  const context = canvas.getContext('2d')
  if (!context) return null
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  return { context, width, height }
}

const getGeometry = (width: number, height: number) => {
  const margin = Math.max(22, Math.min(52, width * 0.06))
  const gap = Math.max(5, Math.min(12, width * 0.012))
  const cell = Math.min(66, (width - margin * 2 - gap * 8) / 9)
  const rowWidth = cell * 9 + gap * 8
  const startX = (width - rowWidth) / 2
  const y = Math.max(122, Math.min(190, height * 0.31))
  return { margin, gap, cell, startX, y }
}

const drawMarkerLine = (
  context: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>,
  color: string,
  width: number,
) => {
  if (points.length < 2) return
  context.save()
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = color
  context.lineWidth = width
  context.globalAlpha = 0.9
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  for (let index = 1; index < points.length - 1; index += 1) {
    const next = points[index + 1]
    const midpoint = {
      x: (points[index].x + next.x) / 2,
      y: (points[index].y + next.y) / 2,
    }
    context.quadraticCurveTo(points[index].x, points[index].y, midpoint.x, midpoint.y)
  }
  const last = points[points.length - 1]
  context.lineTo(last.x, last.y)
  context.stroke()
  context.globalAlpha = 0.12
  context.lineWidth = Math.max(1, width * 0.42)
  context.translate(0.7, -0.5)
  context.stroke()
  context.restore()
}

const getActionDuration = (action: BoardAction) => {
  if (action.type === 'writeEquation' || action.type === 'writeNote') {
    return Math.min(4200, Math.max(1200, action.text.length * 125))
  }
  if (action.type === 'clearTutorLayer') return 180
  return 980
}

export default function Whiteboard({
  actions,
  resetSignal,
  replaySignal,
  onDrawingChange,
}: WhiteboardProps) {
  const tutorCanvasRef = useRef<HTMLCanvasElement>(null)
  const inkCanvasRef = useRef<HTMLCanvasElement>(null)
  const tutorMarkerRef = useRef<HTMLDivElement>(null)
  const activeStroke = useRef<LearnerStroke | null>(null)
  const strokesRef = useRef<LearnerStroke[]>([])
  const visibleActionCount = useRef(0)
  const activeActionProgress = useRef(0)
  const previousActionCount = useRef(0)
  const previousResetSignal = useRef(resetSignal)
  const previousReplaySignal = useRef(replaySignal)
  const animationFrame = useRef<number | null>(null)
  const [strokes, setStrokes] = useState<LearnerStroke[]>([])
  const [redoStack, setRedoStack] = useState<LearnerStroke[]>([])
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState<LearnerStroke['color']>('#15202b')
  const [isDrawing, setIsDrawing] = useState(false)
  const [cursor, setCursor] = useState({ x: 0, y: 0, visible: false })

  useEffect(() => {
    strokesRef.current = strokes
  }, [strokes])

  useEffect(() => {
    onDrawingChange?.(isDrawing)
  }, [isDrawing, onDrawingChange])

  const drawTutorLayer = useCallback(() => {
    const canvas = tutorCanvasRef.current
    if (!canvas) return
    const setup = setupCanvas(canvas)
    if (!setup) return
    const { context, width, height } = setup
    context.clearRect(0, 0, width, height)
    const { margin, gap, cell, startX, y } = getGeometry(width, height)

    context.textBaseline = 'middle'
    context.fillStyle = '#15202b'
    context.textAlign = 'left'
    context.font = '600 14px "IBM Plex Sans", sans-serif'
    context.fillText('SORTED ARRAY', margin, y - 42)
    context.fillStyle = '#6f756f'
    context.font = '500 12px "IBM Plex Sans", sans-serif'
    context.fillText('Target: 31', margin + 108, y - 42)

    values.forEach((value, index) => {
      const x = startX + index * (cell + gap)
      context.fillStyle = '#fffdf7'
      context.strokeStyle = '#c9c6bb'
      context.lineWidth = 1.25
      context.beginPath()
      context.roundRect(x, y, cell, cell, Math.min(12, cell * 0.2))
      context.fill()
      context.stroke()
      context.fillStyle = '#15202b'
      context.textAlign = 'center'
      context.font = `600 ${Math.max(13, Math.min(18, cell * 0.29))}px "Space Grotesk", sans-serif`
      context.fillText(String(value), x + cell / 2, y + cell / 2)
      context.fillStyle = '#8b8e87'
      context.font = '500 11px "IBM Plex Sans", sans-serif'
      context.fillText(String(index), x + cell / 2, y + cell + 17)
    })

    const notePositions = {
      'top-left': { x: margin, y: 42, align: 'left' as CanvasTextAlign },
      'top-center': { x: width / 2, y: 72, align: 'center' as CanvasTextAlign },
      center: { x: width / 2, y: y + cell + 92, align: 'center' as CanvasTextAlign },
      'bottom-left': { x: margin, y: height - 48, align: 'left' as CanvasTextAlign },
      'bottom-center': {
        x: width / 2,
        y: height - 48,
        align: 'center' as CanvasTextAlign,
      },
    }

    let range: { low: number; high: number; progress: number } | null = null

    let marker:
      | {
          x: number
          y: number
          color: string
          lifted?: boolean
        }
      | undefined

    const renderedActions = actions.slice(0, Math.min(actions.length, visibleActionCount.current + 1))
    let lastClearIndex = -1
    renderedActions.forEach((action, index) => {
      const completed = index < visibleActionCount.current || activeActionProgress.current > 0
      if (action.type === 'clearTutorLayer' && completed) {
        lastClearIndex = index
      }
    })

    const latestAnchorAction = new Map<string, number>()
    renderedActions.forEach((action, index) => {
      if (index <= lastClearIndex) return
      if (action.type === "writeNote" || action.type === "writeEquation") {
        latestAnchorAction.set(action.anchor, index)
      }
    })

    renderedActions.forEach((action, actionIndex) => {
      if (actionIndex <= lastClearIndex) return
      if ((action.type === "writeNote" || action.type === "writeEquation") && latestAnchorAction.get(action.anchor) !== actionIndex) return
      const isActive = actionIndex === visibleActionCount.current
      const rawProgress =
        actionIndex < visibleActionCount.current ? 1 : activeActionProgress.current
      const progress = isActive ? 1 - Math.pow(1 - rawProgress, 3) : 1
      if (progress <= 0) return
      if (action.type === 'clearTutorLayer') return
        if (action.type === 'setRange') {
          range = { low: action.low, high: action.high, progress }
          if (isActive) {
            const left = startX + action.low * (cell + gap)
            const right = startX + action.high * (cell + gap) + cell
            marker = {
              x: left + (right - left) * progress,
              y: y + cell + 43,
              color: colorMap.green,
            }
          }
        }

        if (action.type === 'writeEquation' || action.type === 'writeNote') {
          const position = notePositions[action.anchor]
          const textColor = action.type === 'writeNote' ? colorMap[action.color] : colorMap.blue
          const textCursor = drawStrokeText(context, action.text, {
            x: position.x,
            y: position.y,
            size: action.type === 'writeEquation' ? 22 : 20,
            color: textColor,
            progress: rawProgress,
            align: position.align,
          })
          if (isActive && textCursor) {
            marker = {
              ...textCursor,
              color: textColor,
            }
          }
        }

        if (action.type === 'pointToIndex') {
          const x = startX + action.index * (cell + gap) + cell / 2
          const top = y - 10
          context.strokeStyle = colorMap.blue
          context.fillStyle = colorMap.blue
          context.lineWidth = 3
          const labelProgress = Math.min(1, rawProgress / 0.42)
          const arrowProgress = Math.max(0, Math.min(1, (rawProgress - 0.34) / 0.66))
          const arrowStart = top - 48
          const arrowEnd = arrowStart + 42 * arrowProgress
          context.beginPath()
          context.moveTo(x, arrowStart)
          context.lineTo(x, arrowEnd)
          context.stroke()
          if (arrowProgress > 0.82) {
            context.beginPath()
            context.moveTo(x, top)
            context.lineTo(x - 6, top - 10)
            context.lineTo(x + 6, top - 10)
            context.closePath()
            context.fill()
          }
          const labelCursor = drawStrokeText(context, action.label, {
            x,
            y: top - 64,
            size: 17,
            color: colorMap.blue,
            progress: labelProgress,
            align: 'center',
          })
          if (isActive) {
            marker =
              labelProgress < 1 && labelCursor
                ? { ...labelCursor, color: colorMap.blue }
                : { x, y: arrowEnd, color: colorMap.blue }
          }
        }

        if (action.type === 'crossOutRange') {
          const x1 = startX + action.from * (cell + gap) + 5
          const targetX2 = startX + action.to * (cell + gap) + cell - 5
          const x2 = x1 + (targetX2 - x1) * progress
          drawMarkerLine(
            context,
            [
              { x: x1, y: y + 8 },
              { x: x2, y: y + cell - 8 },
            ],
            colorMap.red,
            3.6,
          )
          drawMarkerLine(
            context,
            [
              { x: x1, y: y + cell - 8 },
              { x: x2, y: y + 8 },
            ],
            colorMap.red,
            3.6,
          )
          if (isActive) {
            marker = {
              x: x2,
              y: y + cell - 8,
              color: colorMap.red,
            }
          }
        }

        if (action.type === 'circleIndex') {
          const x = startX + action.index * (cell + gap) + cell / 2
          context.strokeStyle = colorMap[action.color]
          context.lineWidth = 4
          context.globalAlpha = 0.88
          context.beginPath()
          context.ellipse(
            x,
            y + cell / 2,
            cell * 0.61,
            cell * 0.59,
            -0.08,
            0,
            Math.PI * 2 * progress,
          )
          context.stroke()
          context.globalAlpha = 1
          if (isActive) {
            const angle = Math.PI * 2 * progress - 0.08
            marker = {
              x: x + Math.cos(angle) * cell * 0.61,
              y: y + cell / 2 + Math.sin(angle) * cell * 0.59,
              color: colorMap[action.color],
            }
          }
        }
      })

    if (range) {
      const currentRange = range as { low: number; high: number; progress: number }
      const left = startX + currentRange.low * (cell + gap)
      const targetRight = startX + currentRange.high * (cell + gap) + cell
      const right = left + (targetRight - left) * currentRange.progress
      context.strokeStyle = '#21875a'
      context.lineWidth = 3
      context.beginPath()
      context.moveTo(left, y + cell + 34)
      context.lineTo(left, y + cell + 43)
      context.lineTo(right, y + cell + 43)
      context.lineTo(right, y + cell + 34)
      context.stroke()
      if (currentRange.progress > 0.55) {
        const label = `low ${currentRange.low}   ·   high ${currentRange.high}`
        const labelProgress = Math.min(1, (currentRange.progress - 0.55) / 0.45)
        const labelCursor = drawStrokeText(context, label, {
          x: (left + targetRight) / 2,
          y: y + cell + 65,
          size: 16,
          color: colorMap.green,
          progress: labelProgress,
          align: 'center',
        })
        if (
          actions[visibleActionCount.current]?.type === 'setRange' &&
          labelCursor &&
          labelProgress < 1
        ) {
          marker = { ...labelCursor, color: colorMap.green }
        }
      }
    }

    const markerNode = tutorMarkerRef.current
    if (markerNode) {
      if (marker) {
        markerNode.style.opacity = '1'
        markerNode.style.willChange = 'transform'
        markerNode.style.transform = `translate3d(${marker.x - 6}px, ${marker.y - (marker.lifted ? 49 : 42)}px, 0) rotate(-24deg)`
        markerNode.style.setProperty('--marker-color', marker.color)
      } else {
        markerNode.style.opacity = '0'
        markerNode.style.willChange = 'auto'
      }
    }
  }, [actions])

  const redrawInk = useCallback((items = strokesRef.current) => {
    const canvas = inkCanvasRef.current
    if (!canvas) return
    const setup = setupCanvas(canvas)
    if (!setup) return
    const { context, width, height } = setup
    context.clearRect(0, 0, width, height)
    items.forEach((stroke) => {
      const points = stroke.points.map((point) => ({
        x: point.x * width,
        y: point.y * height,
      }))
      const averagePressure =
        stroke.points.reduce((total, point) => total + point.pressure, 0) /
        Math.max(1, stroke.points.length)
      const pressureWidth =
        stroke.mode === 'eraser' ? stroke.width : stroke.width * (0.78 + averagePressure * 0.5)
      if (stroke.mode === 'eraser') {
        context.save()
        context.globalCompositeOperation = 'destination-out'
        drawMarkerLine(context, points, '#000', pressureWidth)
        context.restore()
      } else {
        drawMarkerLine(context, points, stroke.color, pressureWidth)
      }
    })
  }, [])

  useEffect(() => {
    if (animationFrame.current !== null) {
      window.cancelAnimationFrame(animationFrame.current)
      animationFrame.current = null
    }

    const isReset = previousResetSignal.current !== resetSignal
    const isReplay = previousReplaySignal.current !== replaySignal
    previousResetSignal.current = resetSignal
    previousReplaySignal.current = replaySignal
    const previous = isReset || isReplay ? 0 : Math.min(previousActionCount.current, actions.length)

    if (!isReset && !isReplay && actions.length <= previous) {
      previousActionCount.current = actions.length
      visibleActionCount.current = actions.length
      activeActionProgress.current = 0
      drawTutorLayer()
      const frame = window.requestAnimationFrame(() => setIsDrawing(false))
      return () => window.cancelAnimationFrame(frame)
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      previousActionCount.current = actions.length
      visibleActionCount.current = actions.length
      activeActionProgress.current = 0
      drawTutorLayer()
      const frame = window.requestAnimationFrame(() => setIsDrawing(false))
      return () => window.cancelAnimationFrame(frame)
    }

    let actionIndex = previous
    let startedAt: number | null = null
    visibleActionCount.current = previous
    activeActionProgress.current = 0
    drawTutorLayer()

    const animate = (timestamp: number) => {
      if (startedAt === null) {
        startedAt = timestamp
        setIsDrawing(true)
      }
      const duration = getActionDuration(actions[actionIndex])
      const progress = Math.max(0, Math.min(1, (timestamp - startedAt) / duration))
      activeActionProgress.current = progress
      drawTutorLayer()

      if (progress >= 1) {
        actionIndex += 1
        visibleActionCount.current = actionIndex
        activeActionProgress.current = 0
        startedAt = timestamp + 160
        if (actionIndex >= actions.length) {
          previousActionCount.current = actions.length
          animationFrame.current = null
          setIsDrawing(false)
          drawTutorLayer()
          return
        }
      }
      animationFrame.current = window.requestAnimationFrame(animate)
    }

    animationFrame.current = window.requestAnimationFrame(animate)
    return () => {
      if (animationFrame.current !== null) {
        window.cancelAnimationFrame(animationFrame.current)
        animationFrame.current = null
      }
    }
  }, [actions, drawTutorLayer, replaySignal, resetSignal])

  useEffect(() => {
    drawTutorLayer()
    redrawInk()
    const observer = new ResizeObserver(() => {
      drawTutorLayer()
      redrawInk()
    })
    const parent = tutorCanvasRef.current?.parentElement
    if (parent) observer.observe(parent)
    return () => observer.disconnect()
  }, [drawTutorLayer, redrawInk])

  useEffect(() => {
    strokesRef.current = []
    redrawInk([])
  }, [redrawInk, resetSignal])

  useEffect(() => {
    redrawInk(strokes)
  }, [redrawInk, strokes])

  const toPoint = (event: ReactPointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = inkCanvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
      pressure: event.pressure > 0 ? event.pressure : 0.5,
    }
  }

  const startStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = toPoint(event)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)
    activeStroke.current = {
      id: crypto.randomUUID(),
      color,
      width: tool === 'eraser' ? 26 : 3.4,
      mode: tool,
      points: [point],
    }
    setRedoStack([])
  }

  const continueStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = inkCanvasRef.current
    if (canvas) {
      const rect = canvas.getBoundingClientRect()
      setCursor({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        visible: true,
      })
    }
    if (!activeStroke.current) return
    const nativeEvents = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent]
    nativeEvents.forEach((nativeEvent) => {
      const rect = event.currentTarget.getBoundingClientRect()
      activeStroke.current?.points.push({
        x: Math.max(0, Math.min(1, (nativeEvent.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (nativeEvent.clientY - rect.top) / rect.height)),
        pressure: nativeEvent.pressure > 0 ? nativeEvent.pressure : 0.5,
      })
    })
    redrawInk([...strokesRef.current, activeStroke.current])
  }

  const finishStroke = () => {
    const stroke = activeStroke.current
    if (!stroke) return
    if (stroke.points.length === 1) {
      stroke.points.push({ ...stroke.points[0], x: stroke.points[0].x + 0.001 })
    }
    const next = [...strokesRef.current, stroke]
    strokesRef.current = next
    setStrokes(next)
    activeStroke.current = null
  }

  const undo = () => {
    const last = strokes.at(-1)
    if (!last) return
    setStrokes((current) => current.slice(0, -1))
    setRedoStack((current) => [...current, last])
  }

  const redo = () => {
    const last = redoStack.at(-1)
    if (!last) return
    setRedoStack((current) => current.slice(0, -1))
    setStrokes((current) => [...current, last])
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[26px] bg-paper shadow-[0_20px_60px_rgba(0,0,0,.25)]">
      <div className="flex min-h-14 items-center justify-between gap-3 border-b border-black/8 px-3 sm:px-4">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Use marker"
            aria-pressed={tool === 'pen'}
            onClick={() => setTool('pen')}
            className={`grid size-9 place-items-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              tool === 'pen' ? 'bg-ink text-white' : 'text-ink/55 hover:bg-black/5 hover:text-ink'
            }`}
          >
            <Icon name="pen" />
          </button>
          <button
            type="button"
            aria-label="Use eraser"
            aria-pressed={tool === 'eraser'}
            onClick={() => setTool('eraser')}
            className={`grid size-9 place-items-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              tool === 'eraser'
                ? 'bg-ink text-white'
                : 'text-ink/55 hover:bg-black/5 hover:text-ink'
            }`}
          >
            <Icon name="eraser" />
          </button>
          <span className="mx-1 h-5 w-px bg-black/10" />
          {(['#15202b', '#2463eb', '#d9473f'] as const).map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={`Select ${swatch === '#15202b' ? 'black' : swatch === '#2463eb' ? 'blue' : 'red'} marker`}
              aria-pressed={color === swatch}
              onClick={() => {
                setColor(swatch)
                setTool('pen')
              }}
              className={`grid size-8 place-items-center rounded-full transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                color === swatch && tool === 'pen' ? 'bg-black/8' : ''
              }`}
            >
              <span className="size-3.5 rounded-full" style={{ backgroundColor: swatch }} />
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <div
            aria-live="polite"
            className={`mr-1 flex items-center gap-2 rounded-full px-2.5 py-1.5 text-[10px] font-semibold text-blue-700 transition-[opacity,transform] duration-200 ${
              isDrawing
                ? 'translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-1 opacity-0'
            }`}
          >
            <span className="relative size-2">
              <span className="absolute inset-0 animate-ping rounded-full bg-blue-500/45" />
              <span className="absolute inset-0 rounded-full bg-blue-600" />
            </span>
            {isDrawing ? 'Nomi is drawing' : 'Nomi finished drawing'}
          </div>
          <button
            type="button"
            aria-label="Undo last stroke"
            disabled={strokes.length === 0}
            onClick={undo}
            className="grid size-9 place-items-center rounded-xl text-ink/55 transition-colors hover:bg-black/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-25"
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            aria-label="Redo stroke"
            disabled={redoStack.length === 0}
            onClick={redo}
            className="grid size-9 place-items-center rounded-xl text-ink/55 transition-colors hover:bg-black/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-25"
          >
            <Icon name="redo" />
          </button>
          <button
            type="button"
            aria-label="Clear your ink"
            disabled={strokes.length === 0}
            onClick={() => {
              setRedoStack(strokes)
              setStrokes([])
            }}
            className="grid size-9 place-items-center rounded-xl text-ink/55 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-25"
          >
            <Icon name="clear" />
          </button>
        </div>
      </div>
      <div className="whiteboard-grid relative min-h-[380px] flex-1 overflow-hidden">
        <canvas
          ref={tutorCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        />
        <canvas
          ref={inkCanvasRef}
          aria-label="Interactive whiteboard. Draw with a marker or erase your strokes."
          className="absolute inset-0 touch-none cursor-none select-none"
          onPointerDown={startStroke}
          onPointerMove={continueStroke}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          onPointerEnter={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            setCursor({
              x: event.clientX - rect.left,
              y: event.clientY - rect.top,
              visible: true,
            })
          }}
          onPointerLeave={() => setCursor((current) => ({ ...current, visible: false }))}
        />
        <div
          ref={tutorMarkerRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 z-30 h-12 w-3 origin-bottom rounded-[4px_4px_2px_2px] bg-ink opacity-0 shadow-[0_5px_12px_rgba(21,32,43,.28)] after:absolute after:inset-x-[2px] after:bottom-[-5px] after:h-2 after:rounded-b-full after:bg-[var(--marker-color)]"
        >
          <span className="absolute inset-x-0 top-2 h-1 bg-white/35" />
        </div>
        {cursor.visible && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full ${
              tool === 'eraser'
                ? 'size-7 border-2 border-ink/45 bg-white/45'
                : 'size-3 border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,.3)]'
            }`}
            style={{
              left: cursor.x,
              top: cursor.y,
              backgroundColor: tool === 'pen' ? color : undefined,
            }}
          />
        )}
      </div>
    </div>
  )
}
