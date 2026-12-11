import React from 'react';
import { usePlayheadTime } from '../app/playheadStore';
import { formatTimecode } from '../engine/harfiyenEngine';

/**
 * Timecode that follows the playhead at full frame rate. It re-renders only
 * itself, so the panel around it does not re-render on every frame.
 */
export const PlayheadTimecode: React.FC<{ fps: number }> = ({ fps }) => {
  const time = usePlayheadTime();
  return <>{formatTimecode(time, fps)}</>;
};
