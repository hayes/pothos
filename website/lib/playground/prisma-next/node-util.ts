// The ORM's date codecs check for a `Date` with `types.isDate`, which also accepts one from another
// realm.
export const types = {
  isDate: (value: unknown): value is Date =>
    Object.prototype.toString.call(value) === '[object Date]',
};
