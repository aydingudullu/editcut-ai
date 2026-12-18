import React from 'react';
import { getSpeakerInitials } from '../engine/transcriptSpeakers';

interface SpeakerAvatarProps {
  name: string;
  color: string;
  thumbnail?: string;
  active?: boolean;
  size?: 'xs' | 'sm' | 'md';
}

const SIZE_CLASSES: Record<NonNullable<SpeakerAvatarProps['size']>, { box: string; text: string }> = {
  xs: { box: 'w-4 h-4', text: 'text-[8px]' },
  sm: { box: 'w-5 h-5', text: 'text-[9px]' },
  md: { box: 'w-6 h-6', text: 'text-[10px]' },
};

/**
 * Circular speaker avatar (face thumbnail when linked, otherwise color-coded initials).
 * Animates with a GPU-composited radiating voice ring and subtle pulse while active.
 */
export const SpeakerAvatar: React.FC<SpeakerAvatarProps> = ({
  name,
  color,
  thumbnail,
  active = false,
  size = 'sm',
}) => {
  const dims = SIZE_CLASSES[size];
  const initials = getSpeakerInitials(name);

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 ${dims.box}`}>
      {active && (
        <span
          aria-hidden="true"
          className="cc-speaker-ring pointer-events-none absolute inset-0 rounded-full border-[1.5px]"
          style={{ borderColor: color }}
        />
      )}
      <span
        className={`relative inline-flex items-center justify-center w-full h-full rounded-full overflow-hidden font-bold leading-none select-none transition-transform duration-150 ${
          dims.text
        } ${active ? 'cc-speaker-avatar-active' : ''}`}
        style={{
          backgroundColor: thumbnail ? undefined : `${color}26`,
          color: thumbnail ? undefined : color,
          boxShadow: active ? `0 0 0 1.5px ${color}` : `inset 0 0 0 1px ${color}66`,
        }}
      >
        {thumbnail ? (
          <img
            src={thumbnail}
            alt={name}
            className="w-full h-full object-cover"
          />
        ) : (
          initials
        )}
      </span>
    </span>
  );
};

/** Compact 3-bar GPU-composited equalizer shown next to the active speaker's name tag. */
export const SpeakerEqualizer: React.FC<{ color: string }> = ({ color }) => (
  <span
    aria-hidden="true"
    className="inline-flex items-end gap-[1.5px] h-2.5 shrink-0"
  >
    <span
      className="cc-eq-bar-1 w-[2px] h-full rounded-full"
      style={{ backgroundColor: color }}
    />
    <span
      className="cc-eq-bar-2 w-[2px] h-full rounded-full"
      style={{ backgroundColor: color }}
    />
    <span
      className="cc-eq-bar-3 w-[2px] h-full rounded-full"
      style={{ backgroundColor: color }}
    />
  </span>
);
