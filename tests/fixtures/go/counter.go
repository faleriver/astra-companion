package fixture

// Synthetic fixture: callers must synchronize access to this map.
var Counters = map[string]int{}

func Increment(key string) { Counters[key]++ }
