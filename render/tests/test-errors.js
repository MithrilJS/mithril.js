"use strict"

var o = require("ospec")
var components = require("../../test-utils/components")
var domMock = require("../../test-utils/domMock")
var vdom = require("../../render/render")
var m = require("../../render/hyperscript")

o.spec("render errors", function() {
	var $window, root, render, consoleError, logged
	o.beforeEach(function() {
		$window = domMock()
		root = $window.document.createElement("div")
		render = vdom($window)
		logged = []
		consoleError = console.error
		console.error = function(e) { logged.push(e) }
	})
	o.afterEach(function() {
		console.error = consoleError
	})

	function tryRender(vnodes) {
		try { render(root, vnodes) } catch (e) { return e }
		return undefined
	}
	function text(dom) {
		if (dom.nodeType === 3) return dom.nodeValue
		var result = ""
		for (var i = 0; i < dom.childNodes.length; i++) result += text(dom.childNodes[i])
		return result
	}
	function tags(dom) {
		var result = []
		for (var i = 0; i < dom.childNodes.length; i++) result.push(dom.childNodes[i].nodeName)
		return result
	}

	components.forEach(function(cmp) {
		o.spec(cmp.kind, function() {
			var createComponent = cmp.create

			o("a view that throws on update does not stop its siblings from updating", function() {
				var fail = false
				var Bad = createComponent({
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "ok")
					}
				})

				render(root, [m("a", "one"), m(Bad), m("b", "one")])
				fail = true
				var error = tryRender([m("p", "two"), m(Bad), m("b", "two")])

				o(error.message).equals("bad view")
				o(tags(root)).deepEquals(["P", "I", "B"])
				o(text(root)).equals("twooktwo")
			})

			o("the tree stays in sync with the DOM after a view throws on update", function() {
				var fail = false
				var Bad = createComponent({
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "ok")
					}
				})

				render(root, [m("a", "one"), m(Bad)])
				fail = true
				tryRender([m("b", "two"), m(Bad)])
				tryRender([m("a", "three"), m(Bad)])
				tryRender([m("b", "four"), m(Bad)])
				fail = false
				render(root, [m("a", "five"), m(Bad)])

				o(tags(root)).deepEquals(["A", "I"])
				o(text(root)).equals("fiveok")
			})

			o("a view that throws on update keeps its last output and is retried", function() {
				var fail = false
				var count = 0
				var oninit = o.spy()
				var onupdate = o.spy()
				var Bad = createComponent({
					oninit: oninit,
					onupdate: onupdate,
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "n" + ++count)
					}
				})

				render(root, m(Bad))
				var dom = root.firstChild
				fail = true
				o(tryRender(m(Bad)).message).equals("bad view")
				o(tryRender(m(Bad)).message).equals("bad view")

				o(root.firstChild).equals(dom)
				o(text(root)).equals("n1")
				o(onupdate.callCount).equals(0)

				fail = false
				render(root, m(Bad))

				o(root.firstChild).equals(dom)
				o(text(root)).equals("n2")
				o(oninit.callCount).equals(1)
				o(onupdate.callCount).equals(1)
			})

			o("an onbeforeupdate that throws keeps the last output and does not stop siblings", function() {
				var fail = false
				var view = o.spy(function() { return m("i", "ok") })
				var Bad = createComponent({
					onbeforeupdate: function() { if (fail) throw new Error("bad hook") },
					view: view,
				})

				render(root, [m(Bad), m("b", "one")])
				fail = true
				var error = tryRender([m(Bad), m("b", "two")])

				o(error.message).equals("bad hook")
				o(view.callCount).equals(1)
				o(text(root)).equals("oktwo")
			})

			o("a view that throws on creation does not stop its siblings from being created", function() {
				var siblingCreated = o.spy()
				var created = o.spy()
				var Bad = createComponent({
					oncreate: created,
					view: function() { throw new Error("bad view") }
				})

				var error = tryRender([m("a", "one"), m(Bad), m("b", {oncreate: siblingCreated}, "two")])

				o(error.message).equals("bad view")
				o(tags(root)).deepEquals(["A", "B"])
				o(created.callCount).equals(0)
				o(siblingCreated.callCount).equals(1)
			})

			o("an instance that failed on creation can be updated and removed without errors", function() {
				var fail = true
				var onremove = o.spy()
				var Bad = createComponent({
					onremove: onremove,
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "ok")
					}
				})

				o(tryRender([m(Bad), m("b", "one")]).message).equals("bad view")
				fail = false
				render(root, [m(Bad), m("b", "two")])
				render(root, [m(Bad), m("b", "three")])

				// It is not re-initialized (#1311), so it still renders nothing.
				o(tags(root)).deepEquals(["B"])
				o(text(root)).equals("three")

				render(root, [])

				o(root.childNodes.length).equals(0)
				o(onremove.callCount).equals(0)
			})

			o("a failed initialization does not disable later instances of the same component", function() {
				var fail = true
				var oninit = o.spy()
				var oncreate = o.spy()
				var Bad = createComponent({
					oninit: oninit,
					oncreate: oncreate,
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "ok")
					}
				})

				o(tryRender(m(Bad)).message).equals("bad view")
				o(oninit.callCount).equals(1)
				o(oncreate.callCount).equals(0)

				fail = false
				var other = $window.document.createElement("div")
				render(other, m(Bad))

				o(text(other)).equals("ok")
				o(oninit.callCount).equals(2)
				o(oncreate.callCount).equals(1)

				// Remounting the failed one gives it a fresh start, too.
				render(root, [])
				render(root, m(Bad))

				o(text(root)).equals("ok")
				o(oninit.callCount).equals(3)
				o(oncreate.callCount).equals(2)
			})

			o("an error in a nested component does not stop the rest of its parent", function() {
				var fail = false
				var Bad = createComponent({
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "ok")
					}
				})
				var Parent = createComponent({
					view: function(vnode) { return m("div", m("a", vnode.attrs.label), m(Bad), m("b", vnode.attrs.label)) }
				})

				render(root, m(Parent, {label: "one"}))
				fail = true
				var error = tryRender(m(Parent, {label: "two"}))

				o(error.message).equals("bad view")
				o(text(root)).equals("twooktwo")
			})

			o("throws the first error and reports the others", function() {
				var A = createComponent({view: function() { throw new Error("first") }})
				var B = createComponent({view: function() { throw new Error("second") }})
				var C = createComponent({view: function() { throw new Error("third") }})

				var error = tryRender([m(A), m("p", "ok"), m(B), m(C)])

				o(error.message).equals("first")
				o(logged.map(function(e) { return e.message })).deepEquals(["second", "third"])
				o(text(root)).equals("ok")
			})

			o("lifecycle hooks of healthy components still run when a sibling throws", function() {
				var fail = false
				var onupdate = o.spy()
				var Bad = createComponent({
					view: function() {
						if (fail) throw new Error("bad view")
						return m("i", "ok")
					}
				})
				var Good = createComponent({
					onupdate: onupdate,
					view: function() { return m("b", "good") }
				})

				render(root, [m(Bad), m(Good)])
				fail = true
				tryRender([m(Bad), m(Good)])

				o(onupdate.callCount).equals(1)
			})
		})
	})

	o("does not throw when nothing fails", function() {
		o(tryRender([m("a"), m("b")])).equals(undefined)
		o(logged.length).equals(0)
	})

	o("a failure in one root does not leak into a nested render of another root", function() {
		var other = $window.document.createElement("div")
		var innerError
		var Bad = {view: function() { throw new Error("outer") }}
		var Host = {
			oncreate: function() {
				try { render(other, m("p", "inner")) } catch (e) { innerError = e }
			},
			view: function() { return m("div") }
		}

		var error = tryRender([m(Bad), m(Host)])

		o(error.message).equals("outer")
		o(innerError).equals(undefined)
		o(text(other)).equals("inner")
	})
})
