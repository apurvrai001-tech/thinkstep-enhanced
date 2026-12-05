import { describe, expect, it } from 'vitest'
import { boardActionsForReply } from './tutor-actions'
import type { TutoringAction } from '../tutoring/types'

const workedAction: Extract<TutoringAction, { kind: 'worked_solution' }> = {
  kind: 'worked_solution',
  redirectFirst: false,
  trace: [
    { step: 1, low: 0, high: 8, mid: 4, value: 23, decision: 'Set low = 5' },
    { step: 2, low: 5, high: 8, mid: 6, value: 38, decision: 'Set high = 5' },
    { step: 3, low: 5, high: 5, mid: 5, value: 31, decision: 'Target found' },
  ],
  result: { index: 5, inspectedElements: 3 },
  summary: {
    label: 'Getting Started',
    explanation: 'You requested the worked solution.',
    nextStep: 'Practice updating boundaries.',
  },
}

describe('authorized board actions', () => {
  it('never leaks trace steps or final result on hints, clarifications, or redirects', () => {
    const actions: TutoringAction[] = [
      { kind: 'hint', level: 1, gap: 'comparison_direction' },
      { kind: 'hint', level: 2, gap: 'incorrect_midpoint' },
      { kind: 'clarify' },
      { kind: 'redirect' },
    ]
    for (const action of actions) {
      const serialized = JSON.stringify(boardActionsForReply(action, false))
      expect(serialized).not.toContain('Index 5')
      expect(serialized).not.toContain('3 inspected')
      expect(serialized).not.toContain('mid 4')
      expect(serialized).not.toContain('mid 6')
    }
  })

  it('refuses to draw worked solution trace unless workedSolutionAuthorized is true', () => {
    expect(boardActionsForReply(workedAction, false)).toEqual([])
  })

  it('visualizes the returned worked trace once authorized', () => {
    const board = boardActionsForReply(workedAction, true)
    expect(board[0]).toEqual({ type: 'clearTutorLayer' })
    expect(board).toContainEqual({ type: 'pointToIndex', index: 4, label: 'mid 4: 23' })
    expect(board).toContainEqual({ type: 'crossOutRange', from: 0, to: 4 })
    expect(board).toContainEqual({ type: 'pointToIndex', index: 6, label: 'mid 6: 38' })
    expect(board).toContainEqual({ type: 'crossOutRange', from: 6, to: 8 })
    expect(board).toContainEqual({ type: 'circleIndex', index: 5, color: 'green' })
    expect(board).toContainEqual({
      type: 'writeNote',
      text: 'Index 5 · 3 inspected',
      anchor: 'bottom-center',
      color: 'green',
    })
  })
})

  it('differentiates Level 1 and Level 2 board cues without leaking protected trace', () => {
    const l1 = boardActionsForReply({ kind: 'hint', level: 1, gap: 'boundary_update' }, false)
    const l2 = boardActionsForReply({ kind: 'hint', level: 2, gap: 'boundary_update' }, false)
    expect(l1).not.toEqual(l2)
    const combined = JSON.stringify([l1, l2])
    expect(combined).not.toContain('Index 5')
    expect(combined).not.toContain('3 inspected')
    expect(combined).not.toContain('mid 4')
  })
