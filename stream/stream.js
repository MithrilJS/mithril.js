/* eslint-disable */
;(function() {
"use strict"
/* eslint-enable */
Stream.SKIP = {}
Stream.lift = lift
Stream.scan = scan
Stream.merge = merge
Stream.combine = combine
Stream.scanMerge = scanMerge
Stream["fantasy-land/of"] = Stream

var warnedHalt = false
Object.defineProperty(Stream, "HALT", {
	get: function() {
		warnedHalt || console.log("HALT is deprecated and has been renamed to SKIP");
		warnedHalt = true
		return Stream.SKIP
	}
})

function Stream(value) {
	var dependentStreams = []
	var dependentFns = []
	// The state to go back to when an announced change doesn't arrive.
	var settledState

	function stream(v) {
		if (arguments.length) {
			if (v !== Stream.SKIP) {
				value = v
				if (open(stream)) {
					// Not `stream._changing()`: `combine` overrides that one to forward
					// announcements coming from upstream, which this is not.
					changing()
					stream._state = "active"
					// Cloning the lists to ensure they're still iterated in intended
					// order
					var streams = dependentStreams.slice()
					var fns = dependentFns.slice()
					var i = 0
					try {
						for (; i < streams.length; i++) {
							if (open(streams[i])) streams[i](fns[i](value))
						}
					} finally {
						// Only reached with `i < streams.length` if a callback threw. The
						// remaining dependents won't be updated then.
						for (; i < streams.length; i++) streams[i]._unchanging(true)
					}
				}
			}
			// The change announced by `_changing()` was skipped.
			else if (stream._state === "changing") stream._unchanging(false)
		}

		return value
	}

	stream.constructor = Stream
	stream._state = arguments.length && value !== Stream.SKIP ? "active" : "pending"
	stream._parents = []

	// Announces that this stream and everything downstream is about to change.
	// `combine` uses it to wait for all its sources before updating.
	function changing() {
		if (open(stream)) {
			if (stream._state !== "changing") settledState = stream._state
			stream._state = "changing"
		}
		dependentStreams.forEach(function(s) {
			s._changing()
		})
	}
	stream._changing = changing

	// Takes back the announcement, for this stream and everything downstream.
	// `silent` is set while an error is propagating: no callback may run then.
	stream._unchanging = function(silent) {
		if (stream._state === "changing") stream._state = settledState
		dependentStreams.slice().forEach(function(s) {
			s._unchanging(silent)
		})
	}

	stream._map = function(fn, ignoreInitial) {
		var target = ignoreInitial ? Stream() : Stream(fn(value))
		target._parents.push(stream)
		dependentStreams.push(target)
		dependentFns.push(fn)
		return target
	}

	stream.map = function(fn) {
		return stream._map(fn, stream._state !== "active")
	}

	var end
	function createEnd() {
		end = Stream()
		end.map(function(value) {
			if (value === true) {
				stream._parents.forEach(function (p) {p._unregisterChild(stream)})
				stream._state = "ended"
				stream._parents.length = dependentStreams.length = dependentFns.length = 0
			}
			return value
		})
		return end
	}

	stream.toJSON = function() { return value != null && typeof value.toJSON === "function" ? value.toJSON() : value }

	stream["fantasy-land/map"] = stream.map
	stream["fantasy-land/ap"] = function(x) { return combine(function(s1, s2) { return s1()(s2()) }, [x, stream]) }

	stream._unregisterChild = function(child) {
		var childIndex = dependentStreams.indexOf(child)
		if (childIndex !== -1) {
			dependentStreams.splice(childIndex, 1)
			dependentFns.splice(childIndex, 1)
		}
	}

	Object.defineProperty(stream, "end", {
		get: function() { return end || createEnd() }
	})

	return stream
}

function combine(fn, streams) {
	var ready = streams.every(function(s) {
		if (s.constructor !== Stream)
			throw new Error("Ensure that each item passed to stream.combine/stream.merge/lift is a stream.")
		return s._state === "active"
	})
	var stream = ready
		? Stream(fn.apply(null, streams.concat([streams])))
		: Stream()

	var changed = []

	// Updates the combined stream once every change announced upstream has
	// arrived, so that it runs once per upstream update and never sees a mix of
	// old and new values. `current` is the mapper being updated, if any.
	function settle(current) {
		for (var i = 0; i < mappers.length; i++) {
			if (mappers[i] !== current && mappers[i]._state === "changing") return
		}
		if (changed.length !== 0 && (ready || streams.every(function(s) { return s._state !== "pending" }))) {
			ready = true
			var list = changed
			changed = []
			stream(fn.apply(null, streams.concat([list])))
		}
		// Nothing to emit, so take back what was announced downstream.
		else stream._unchanging(false)
	}

	var mappers = streams.map(function(s) {
		var mapper = s._map(function(value) {
			changed.push(s)
			settle(mapper)
			return value
		}, true)
		var changing = mapper._changing
		var unchanging = mapper._unchanging
		// The combined stream isn't a regular dependent of the mappers, so the
		// announcements have to be forwarded to it by hand.
		mapper._changing = function() {
			changing()
			stream._changing()
		}
		mapper._unchanging = function(silent) {
			unchanging(silent)
			if (silent) stream._unchanging(true)
			else settle()
		}
		return mapper
	})

	var endStream = stream.end.map(function(value) {
		if (value === true) {
			mappers.forEach(function(mapper) { mapper.end(true) })
			endStream.end(true)
		}
		return undefined
	})

	return stream
}

function merge(streams) {
	return combine(function() { return streams.map(function(s) { return s() }) }, streams)
}

function scan(fn, acc, origin) {
	var stream = origin.map(function(v) {
		var next = fn(acc, v)
		if (next !== Stream.SKIP) acc = next
		return next
	})
	stream(acc)
	return stream
}

function scanMerge(tuples, seed) {
	var streams = tuples.map(function(tuple) { return tuple[0] })

	var stream = combine(function() {
		var changed = arguments[arguments.length - 1]
		streams.forEach(function(stream, i) {
			if (changed.indexOf(stream) > -1)
				seed = tuples[i][1](seed, stream())
		})

		return seed
	}, streams)

	stream(seed)

	return stream
}

function lift() {
	var fn = arguments[0]
	var streams = Array.prototype.slice.call(arguments, 1)
	return merge(streams).map(function(streams) {
		return fn.apply(undefined, streams)
	})
}

function open(s) {
	return s._state === "pending" || s._state === "active" || s._state === "changing"
}

if (typeof module !== "undefined") module["exports"] = Stream
else if (typeof window.m === "function" && !("stream" in window.m)) window.m.stream = Stream
else window.m = {stream : Stream}

}());
