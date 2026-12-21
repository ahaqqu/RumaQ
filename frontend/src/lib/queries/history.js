import { useQuery, useMutation } from '@tanstack/react-query'
import { getPurchases, getPurchasePatterns, sendChatMessage } from '../api'

export function useHistory(filters = {}) {
  return useQuery({
    queryKey: ['purchases', filters],
    queryFn: () => getPurchases(filters),
    staleTime: 1000 * 60,
  })
}

export function usePurchasePatterns() {
  return useQuery({
    queryKey: ['purchase-patterns'],
    queryFn: () => getPurchasePatterns(),
    staleTime: 1000 * 60 * 5,
  })
}

// Reply/error state lives with the caller through the lifecycle callbacks:
// the component that owns the reply panel updates it on settlement, so no
// send() closure needs to call setState (React Compiler
// set-state-in-effect, oxlint 1.97).
export function useSendChatMessage({ onSuccess, onError } = {}) {
  return useMutation({
    mutationFn: ({ message, history }) => sendChatMessage(message, history),
    onSuccess,
    onError,
  })
}
