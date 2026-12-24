import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../api/client'
import type { AnnotationPayload, EditableTask, Layer } from '../api/types'

/**
 * Load work the annotator already submitted, to edit it into an update
 * request. Fills the workspace with the open request's proposal if there is
 * one, otherwise with what was submitted. Pass no taskId to switch it off.
 */
export function useEditTask(taskId: string | undefined, layer: Layer, restore: (payload: AnnotationPayload) => void) {
  const [data, setData] = useState<EditableTask | null>(null)
  const [loading, setLoading] = useState(Boolean(taskId))
  const [error, setError] = useState<string | null>(null)
  const restoreRef = useRef(restore)
  restoreRef.current = restore

  useEffect(() => {
    if (!taskId) return
    let cancelled = false
    setLoading(true)
    api
      .openForEdit(taskId)
      .then((d) => {
        if (cancelled) return
        if (d.task.layer !== layer) {
          setError(`This is a ${d.task.layer === 'layer_1' ? 'Layer 1' : 'Layer 2'} task.`)
          return
        }
        restoreRef.current(d.pending?.payload ?? d.current)
        setData(d)
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [taskId, layer])

  return { data, task: data?.task ?? null, loading, error }
}
