// A Map used as a cache with a bound: past `max` entries the oldest go
// first. Keys must carry everything that changes the value.
export function keep(map, key, value, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
  return value;
}
