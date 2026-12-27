import { hasOwn } from '../type-utils';

describe('hasOwn', () => {
  it('distinguishes own properties with undefined values from missing or inherited ones', () => {
    const value = { present: undefined };
    expect(hasOwn(value, 'present')).toBe(true);
    expect(hasOwn(value, 'missing')).toBe(false);
    expect(hasOwn(value, 'constructor')).toBe(false);
    expect(hasOwn(value, '__proto__')).toBe(false);
  });

  it('works with a null prototype and a shadowed hasOwnProperty', () => {
    const value = Object.create(null);
    value.hasOwnProperty = false;
    value.__proto__ = 'stored';
    expect(hasOwn(value, 'hasOwnProperty')).toBe(true);
    expect(hasOwn(value, '__proto__')).toBe(true);
    expect(hasOwn(value, 'toString')).toBe(false);
  });

  it('supports numeric keys and symbols', () => {
    const key = Symbol('key');
    const value = { 0: false, [key]: null };
    expect(hasOwn(value, 0)).toBe(true);
    expect(hasOwn(value, key)).toBe(true);
    expect(hasOwn(value, Symbol('key'))).toBe(false);
  });
});
