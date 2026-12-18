import { useQuery } from '@tanstack/react-query';
import { api, BUSY, type Execution, type ExecEvent } from './api';

export function useExecution(id?: string | null) {
  const exec = useQuery({
    queryKey: ['execution', id], enabled: !!id,
    queryFn: () => api.get<Execution>(`/executions/${id}`),
    refetchInterval: (q) => (q.state.data && BUSY.includes(q.state.data.status) ? 1200 : false),
  });
  const live = !!exec.data && BUSY.includes(exec.data.status);
  const events = useQuery({
    queryKey: ['events', id], enabled: !!id,
    queryFn: () => api.get<ExecEvent[]>(`/executions/${id}/events`),
    refetchInterval: live ? 1000 : false,
  });
  return { exec, events, live };
}
