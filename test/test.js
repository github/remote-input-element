describe('remote-input', function () {
  describe('element creation', function () {
    it('creates from document.createElement', function () {
      const el = document.createElement('remote-input')
      assert.equal('REMOTE-INPUT', el.nodeName)
    })

    it('creates from constructor', function () {
      const el = new window.RemoteInputElement()
      assert.equal('REMOTE-INPUT', el.nodeName)
    })
  })

  describe('after tree insertion', function () {
    let remoteInput
    let input
    let results

    beforeEach(function () {
      document.body.innerHTML = `
        <remote-input aria-owns="results" src="/results">
          <input>
        </remote-input>
        <div id="results"></div>
      `
      remoteInput = document.querySelector('remote-input')
      input = remoteInput.querySelector('input')
      results = document.querySelector('#results')
    })

    afterEach(function () {
      document.body.innerHTML = ''
      remoteInput = null
      input = null
      results = null
    })

    for (const missing of ['source', 'results']) {
      it(`retries an unchanged query when the missing ${missing} becomes available`, async function () {
        if (missing === 'source') remoteInput.removeAttribute('src')
        else results.remove()
        let loads = 0
        remoteInput.addEventListener('loadstart', () => loads++)
        changeValue(input, 'test')
        assert.equal(loads, 0)

        if (missing === 'source') remoteInput.src = '/results'
        else document.body.append(results)
        const success = once(remoteInput, 'remote-input-success')
        input.dispatchEvent(new Event('focus'))
        await success
        assert.equal(loads, 1)
        assert.equal(
          results.querySelector('ol').getAttribute('data-src'),
          '/results?q=test'
        )

        input.dispatchEvent(new Event('focus'))
        assert.equal(loads, 1)
      })
    }

    for (const [src, failure] of [
      ['/500', 'remote-input-error'],
      ['/network-error', 'error']
    ]) {
      it(`retries an unchanged query on focus after ${failure}`, async function () {
        remoteInput.removeAttribute('src')
        remoteInput.src = src
        const failed = once(remoteInput, failure)
        changeValue(input, 'hubot')
        await failed
        await nextTick()

        const retried = once(remoteInput, failure)
        input.dispatchEvent(new Event('focus'))
        assert.isTrue(remoteInput.hasAttribute('loading'))
        await retried
        await nextTick()
      })
    }

    it('keeps a newer result cached when an earlier request fails late', async function () {
      const originalFetch = window.fetch
      const pending = []
      window.fetch = () => new Promise((resolve) => pending.push(resolve))
      try {
        changeValue(input, 'old')
        changeValue(input, 'new')
        const success = once(remoteInput, 'remote-input-success')
        pending[1](new Response('new result'))
        await success

        pending[0](new Response('old failure', { status: 500 }))
        await new Promise((resolve) => setTimeout(resolve, 0))
        input.dispatchEvent(new Event('focus'))

        assert.equal(results.textContent, 'new result')
        assert.equal(pending.length, 2)
      } finally {
        window.fetch = originalFetch
      }
    })

    it('keeps the search started by a loadstart listener', async function () {
      remoteInput.addEventListener(
        'loadstart',
        () => changeValue(input, 'new'),
        {
          once: true
        }
      )
      const success = once(remoteInput, 'remote-input-success')
      changeValue(input, 'old')
      await success
      assert.equal(
        results.querySelector('ol').getAttribute('data-src'),
        '/results?q=new'
      )
    })

    for (const name of ['error', 'loadend']) {
      it(`allows an immediate retry from ${name}`, async function () {
        const originalFetch = window.fetch
        let requests = 0
        window.fetch = async () => {
          if (++requests === 1) throw new TypeError('offline')
          return new Response('retried')
        }
        try {
          remoteInput.addEventListener(
            name,
            () => input.dispatchEvent(new Event('focus')),
            { once: true }
          )
          const failed = once(remoteInput, 'loadend')
          const success = once(remoteInput, 'remote-input-success')
          changeValue(input, 'test')
          await failed
          assert.equal(requests, 2)
          await success
          assert.equal(results.textContent, 'retried')
        } finally {
          window.fetch = originalFetch
        }
      })
    }

    it('emits network events in order', async function () {
      const events = []
      const track = (event) => events.push(event.type)

      remoteInput.addEventListener('loadstart', track)
      remoteInput.addEventListener('load', track)
      remoteInput.addEventListener('loadend', track)

      const completed = Promise.all([
        once(remoteInput, 'loadstart'),
        once(remoteInput, 'load'),
        once(remoteInput, 'loadend')
      ])
      changeValue(input, 'test')
      await completed

      assert.deepEqual(['loadstart', 'load', 'loadend'], events)
    })

    it('loads content', async function () {
      assert.equal(results.innerHTML, '')

      const success = once(remoteInput, 'remote-input-success')
      const loadend = once(remoteInput, 'loadend')

      changeValue(input, 'test')

      await success
      await loadend
      assert.equal(
        results.querySelector('ol').getAttribute('data-src'),
        '/results?q=test'
      )
    })

    it('handles not ok responses', async function () {
      remoteInput.src = '/500'
      assert.equal(results.innerHTML, '')

      const error = once(remoteInput, 'remote-input-error')
      const loadend = once(remoteInput, 'loadend')

      changeValue(input, 'test')

      await loadend
      await error

      assert.equal(results.innerHTML, '', 'nothing was appended')
    })

    it('handles network error', async function () {
      remoteInput.src = '/network-error'
      assert.equal(results.innerHTML, '')

      const result = once(remoteInput, 'error')

      changeValue(input, 'test')
      assert.ok(
        remoteInput.hasAttribute('loading'),
        'loading attribute should have been added'
      )

      await result
      await nextTick()
      assert.equal(results.innerHTML, '', 'nothing was appended')
      assert.notOk(
        remoteInput.hasAttribute('loading'),
        'loading attribute should have been removed'
      )
    })

    it('repects param attribute', async function () {
      remoteInput.setAttribute('param', 'robot')
      assert.equal(results.innerHTML, '')

      const result = once(remoteInput, 'remote-input-success')

      changeValue(input, 'test')

      await result
      assert.equal(
        results.querySelector('ol').getAttribute('data-src'),
        '/results?robot=test'
      )
    })

    it('loads content again after src is changed', async function () {
      const result1 = once(remoteInput, 'remote-input-success')
      changeValue(input, 'test')

      await result1
      assert.equal(
        results.querySelector('ol').getAttribute('data-src'),
        '/results?q=test'
      )

      const result2 = once(remoteInput, 'remote-input-success')
      remoteInput.src = '/srcChanged'

      await result2
      assert.equal(
        results.querySelector('ol').getAttribute('data-src'),
        '/srcChanged?q=test'
      )
    })

    it('check eventType', async function () {
      const result = new Promise((resolve) => {
        remoteInput.addEventListener('remote-input-success', (event) => {
          resolve(event)
        })
      })
      changeValue(input, 'test')

      const value = await result
      assert.equal(value.detail.eventType, 'change')
    })
  })
})

function changeValue(input, value) {
  input.value = value
  input.dispatchEvent(new Event('change'))
}

function nextTick() {
  return Promise.resolve()
}

function once(element, eventName) {
  return new Promise((resolve) => {
    element.addEventListener(eventName, resolve, { once: true })
  })
}
