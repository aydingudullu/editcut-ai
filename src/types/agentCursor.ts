export interface AgentCursorState {
  visible: boolean;
  actor: string;
  label: string;
  timeSec: number;
  clipId?: string | null;
  updatedAt: number;
}
