import { describe, expect, it } from '@jest/globals';
import { noPlacesMessage } from '../noPlacesMessage';

describe('noPlacesMessage', () => {
  it('says the post names no place when its caption was read', () => {
    const message = noPlacesMessage({ platform: 'instagram', caption: 'Merry Xmas!' }, true);
    expect(message).toContain('doesn’t name a place');
    expect(message).not.toContain('couldn’t read');
  });

  it('says the caption could not be read when it was not', () => {
    expect(noPlacesMessage({ platform: 'instagram' }, true)).toContain('couldn’t read this post’s caption');
  });
});
