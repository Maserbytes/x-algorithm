import type { JSX } from 'preact';

interface BipolarSliderProps {
  label: string;
  description?: string;
  value: number;
  onChange: (value: number) => void;
  bipolar?: boolean;
  badgeText?: string;
  rightSlot?: JSX.Element;
}

export function BipolarSlider({
  label,
  description,
  value,
  onChange,
  bipolar = true,
  badgeText,
  rightSlot,
}: BipolarSliderProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));

  let tone: 'neutral' | 'boost' | 'max' | 'reduce' | 'suppress' = 'neutral';
  let statusText = badgeText || `${clamped}`;

  if (bipolar && !badgeText) {
    if (clamped === 0) {
      tone = 'suppress';
      statusText = '0 · Suppress';
    } else if (clamped < 45) {
      tone = 'reduce';
      statusText = `${clamped} · Demote`;
    } else if (clamped <= 55) {
      tone = 'neutral';
      statusText = `${clamped} · Neutral`;
    } else if (clamped >= 85) {
      tone = 'max';
      statusText = `${clamped} · Max`;
    } else {
      tone = 'boost';
      statusText = `${clamped} · Boost`;
    }
  } else if (!bipolar && !badgeText) {
    tone = clamped >= 75 ? 'boost' : clamped <= 20 ? 'reduce' : 'neutral';
    statusText = `${clamped}`;
  }

  let fillLeft = 0;
  let fillWidth = clamped;
  let fillColor = 'var(--xa-accent)';

  if (bipolar) {
    if (clamped >= 50) {
      fillLeft = 50;
      fillWidth = clamped - 50;
      fillColor = clamped >= 85 ? 'var(--xa-positive)' : 'var(--xa-accent)';
    } else {
      fillLeft = clamped;
      fillWidth = 50 - clamped;
      fillColor = clamped === 0 ? 'var(--xa-danger)' : 'var(--xa-warn)';
    }
  } else {
    fillLeft = 0;
    fillWidth = clamped;
    fillColor = 'var(--xa-accent)';
  }

  return (
    <div class="xa-slider-row">
      <div class="xa-slider-head">
        <span class="xa-slider-label">{label}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {rightSlot}
          <span class="xa-slider-badge xa-tabular" data-tone={tone}>
            {statusText}
          </span>
        </div>
      </div>
      {description ? <div class="xa-slider-sub">{description}</div> : null}
      <div class="xa-bipolar-wrap">
        <div class="xa-bipolar-track">
          <div
            class="xa-bipolar-fill"
            style={{
              left: `${fillLeft}%`,
              width: `${fillWidth}%`,
              backgroundColor: fillColor,
            }}
          />
        </div>
        {bipolar ? <div class="xa-bipolar-tick" aria-hidden="true" /> : null}
        <input
          class="xa-bipolar-input"
          type="range"
          min={0}
          max={100}
          value={clamped}
          aria-label={label}
          onInput={(e) => onChange(Number((e.target as HTMLInputElement).value))}
        />
      </div>
    </div>
  );
}
