// Colours of the drawn sky by time of day (HomeSky) and the grass under it (also the ground of the overview's
// garment card), kept in one place so both match.
import type { DayPart } from '../../utils/dryingDay';

export const SKY: Record<DayPart, { top: string; bottom: string; grass: string }> = {
  dawn: { top: '#9FB8D9', bottom: '#F7CDB4', grass: '#AFC79E' },
  day: { top: '#9CCBEB', bottom: '#D8ECF8', grass: '#B9D6A8' },
  dusk: { top: '#6A6FA8', bottom: '#F4A57A', grass: '#8FA07E' },
  night: { top: '#1C2840', bottom: '#34466A', grass: '#3E5245' },
};
