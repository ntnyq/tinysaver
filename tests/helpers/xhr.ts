import { vi } from 'vitest'

export function createCorsResponse() {
  const response = new Response()

  Object.defineProperty(response, 'type', { value: 'cors' })

  return response
}

class MockRequest extends EventTarget {
  response = new Blob(['remote content'])
  responseType = ''
  status = 200
  statusText = 'response status'
  withCredentials = false
  setRequestHeader = vi.fn<XMLHttpRequest['setRequestHeader']>()

  abort() {
    this.dispatchEvent(new Event('abort'))
  }

  open() {}
  send = vi.fn<() => void>()

  respondOnSend(event: 'load' | 'error') {
    this.send.mockImplementation(() => {
      this.dispatchEvent(new Event(event))
    })
  }
}

export function createRequest(status = 200) {
  const request = new MockRequest()

  request.status = status

  function createXMLHttpRequest() {
    return request
  }

  vi.stubGlobal('XMLHttpRequest', createXMLHttpRequest)

  return request
}
