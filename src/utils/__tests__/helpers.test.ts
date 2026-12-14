import { zip, clamp, getFriendlyDate, getCover, fixEncoding, stripMarkdown, formatDuration } from '../helpers';

describe('zip', () => {
  it('combines equal-length prop and value arrays into an object', () => {
    const result = zip(['title', 'artist', 'year'], ['Jump', 'Van Halen', '1984']);
    expect(result).toEqual({ title: 'Jump', artist: 'Van Halen', year: '1984' });
  });

  it('returns empty object for empty inputs', () => {
    expect(zip([], [])).toEqual({});
  });

  it('maps undefined for props longer than values', () => {
    const result = zip(['a', 'b', 'c'], ['1', '2']);
    expect(result).toEqual({ a: '1', b: '2', c: undefined });
  });
});

describe('clamp', () => {
  it('returns min when value is below range', () => {
    expect(clamp(-5, 0, 10)).toBe(0);
  });

  it('returns max when value is above range', () => {
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it('returns value when within range', () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });

  it('returns boundary when value equals min', () => {
    expect(clamp(0, 0, 10)).toBe(0);
  });

  it('returns boundary when value equals max', () => {
    expect(clamp(10, 0, 10)).toBe(10);
  });
});

describe('getFriendlyDate', () => {
  it('formats ISO date to Italian locale', () => {
    const result = getFriendlyDate('2024-01-15');
    expect(result).toMatch(/15/);
    expect(result).toMatch(/2024/);
    expect(result).toMatch(/gennaio/i);
  });

  it('handles a different month', () => {
    const result = getFriendlyDate('2023-12-25');
    expect(result).toMatch(/25/);
    expect(result).toMatch(/dicembre/i);
    expect(result).toMatch(/2023/);
  });
});

describe('getCover', () => {
  it('returns empty string when cover data is missing', () => {
    expect(getCover({}, 'https://api.example.com')).toBe('');
    expect(getCover({ cover: undefined }, 'https://api.example.com')).toBe('');
    expect(getCover({ cover: null }, 'https://api.example.com')).toBe('');
  });

  it('constructs URL with small_ prefix for large images', () => {
    const attrs = {
      cover: {
        url: '/uploads/cover.jpg',
        hash: 'abc123',
        ext: '.jpg',
        width: 800,
      },
    };
    const result = getCover(attrs, 'https://api.example.com');
    expect(result).toBe('https://api.example.com/uploads/small_abc123.jpg');
  });

  it('constructs URL without prefix for small images', () => {
    const attrs = {
      cover: {
        url: '/uploads/cover.jpg',
        hash: 'abc123',
        ext: '.jpg',
        width: 300,
      },
    };
    const result = getCover(attrs, 'https://api.example.com');
    expect(result).toBe('https://api.example.com/uploads/abc123.jpg');
  });
});

describe('fixEncoding', () => {
  it('returns empty/falsy input unchanged', () => {
    expect(fixEncoding('')).toBe('');
  });

  it('returns valid UTF-8 text unchanged', () => {
    expect(fixEncoding('Hello World')).toBe('Hello World');
  });

  it('returns Italian characters unchanged when valid UTF-8', () => {
    expect(fixEncoding('caffè')).toBe('caffè');
  });
});

describe('stripMarkdown', () => {
  it('returns empty string for null, undefined, or empty input', () => {
    expect(stripMarkdown('')).toBe('');
    expect(stripMarkdown(null)).toBe('');
    expect(stripMarkdown(undefined)).toBe('');
  });

  it('strips headings, links, formatting, bullets, HTML tags, and collapses whitespace', () => {
    const md = `# Titolo\n\n<video controls><source src="/uploads/clip.mp4"></video>\n\n**Grassetto** e *corsivo* con [un link](https://webe.radio) e \`codice\`.\n\n- Primo punto\n> Citazione`;
    expect(stripMarkdown(md)).toBe('Titolo Grassetto e corsivo con un link e codice. Primo punto Citazione');
  });
});

describe('formatDuration', () => {
  it('returns 00:00 for 0, negative, or non-finite values', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(-12)).toBe('00:00');
    expect(formatDuration(Number.NaN)).toBe('00:00');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('00:00');
  });

  it('formats seconds and minutes as MM:SS', () => {
    expect(formatDuration(9.8)).toBe('00:09');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(600)).toBe('10:00');
  });

  it('formats durations >= 1 hour as H:MM:SS', () => {
    expect(formatDuration(3600)).toBe('1:00:00');
    expect(formatDuration(3909)).toBe('1:05:09');
  });
});
