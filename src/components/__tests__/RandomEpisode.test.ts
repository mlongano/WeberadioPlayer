import { pickRandomEpisode } from '../RandomEpisode';
import type { Episode } from '@/src/api/types';

jest.mock('@/src/services/AudioManager', () => ({ audioManager: {} }));
jest.mock('../EpisodeCard', () => 'EpisodeCard');

const episode = (slug: string) => ({ slug }) as Episode;

describe('pickRandomEpisode', () => {
  it('returns null when nothing is playable', () => {
    expect(pickRandomEpisode([])).toBeNull();
  });

  it('never repeats the current episode when another one exists', () => {
    const list = [episode('a'), episode('b')];
    for (let i = 0; i < 20; i++) {
      expect(pickRandomEpisode(list, 'a')?.slug).toBe('b');
    }
  });

  it('keeps the only episode available', () => {
    expect(pickRandomEpisode([episode('a')], 'a')?.slug).toBe('a');
  });
});
