import { memo } from 'react';
import { useSubtitle } from '@/context/subtitle-context';

interface SubtitleProps {
  collapsedPet: boolean;
  active: boolean;
}

const Subtitle = memo(function Subtitle({ collapsedPet, active }: SubtitleProps): JSX.Element | null {
  const { subtitleText, showSubtitle } = useSubtitle();
  if (!collapsedPet) return null;

  const text = active && showSubtitle ? subtitleText.trim() : '';
  return <div className="pet-subtitle" data-visible={Boolean(text)} role="status" aria-atomic="true" aria-label="桌宠字幕">
    {text && <p>{text}</p>}
  </div>;
});

export default Subtitle;
