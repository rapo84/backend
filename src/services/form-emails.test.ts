import { describe, it, expect } from 'vitest'
import type { ClientConfig, FormSettings } from './clients'
import {
  FormError,
  MAX_FIELDS,
  MAX_FORM_NAME_LENGTH,
  MAX_KEY_LENGTH,
  MAX_VALUE_LENGTH,
  buildConfirmationEmail,
  buildFormEmails,
  buildOwnerEmail,
  escapeHtml,
  getTurnstileToken,
  parseFormBody,
} from './form-emails'

const forms: FormSettings = {
  from: 'Web A <hola@dominioa.com>',
  confirmation: {
    subject: 'Hemos recibido tu solicitud',
    text: 'Gracias por escribirnos.\n\nTe responderemos lo antes posible.',
  },
  turnstileSecret: 'secreto-de-prueba',
}

const client: ClientConfig = {
  slug: 'cliente-a',
  name: 'Cliente A',
  status: 'active',
  owners: ['uno@dominioa.com', 'dos@dominioa.com'],
  origins: ['https://dominioa.com'],
  forms,
}

const valid = {
  Nombre: 'Ana Pérez',
  email: 'ana@ejemplo.com',
  Teléfono: '600 123 456',
  Mensaje: 'Quisiera un presupuesto.',
}

const fail = (body: unknown) => {
  try {
    parseFormBody(body)
  } catch (e) {
    return e instanceof FormError ? e.message : 'OTRO'
  }
  return 'SIN_ERROR'
}

describe('parseFormBody', () => {
  it('devuelve los campos en orden y el email', () => {
    const form = parseFormBody(valid)
    expect(form.email).toBe('ana@ejemplo.com')
    expect(form.formName).toBeNull()
    expect(form.fields.map((f) => f.label)).toEqual(['Nombre', 'email', 'Teléfono', 'Mensaje'])
  })

  it('acepta campos arbitrarios, sean cuantos sean', () => {
    const form = parseFormBody({ email: 'a@b.com', Empresa: 'ACME', Presupuesto: '5000', Plazo: 'urgente' })
    expect(form.fields).toHaveLength(4)
  })

  it.each([null, undefined, 'texto', 42, ['email', 'a@b.com']])(
    'rechaza un cuerpo que no es un objeto (%j)',
    (body) => {
      expect(fail(body)).toContain('objeto JSON')
    },
  )

  it('exige email', () => {
    expect(fail({ Nombre: 'Ana' })).toContain('Falta el campo "email"')
  })

  it('trata un email vacío como ausente', () => {
    expect(fail({ email: '   ' })).toContain('Falta el campo "email"')
  })

  it.each(['no-es-correo', 'a@b', 'a b@c.com', 'a@b.com\nBcc: x@y.com'])(
    'rechaza un email inválido (%j)',
    (email) => {
      expect(fail({ email })).toContain('correo válido')
    },
  )

  it('rechaza un email que no es texto', () => {
    expect(fail({ email: 123 })).toContain('debe ser texto')
  })

  it('rechaza más de MAX_FIELDS campos', () => {
    const body: Record<string, string> = { email: 'a@b.com' }
    for (let i = 0; i < MAX_FIELDS; i++) body[`c${i}`] = 'x'
    expect(fail(body)).toContain('Demasiados campos')
  })

  it('acepta exactamente MAX_FIELDS campos', () => {
    const body: Record<string, string> = { email: 'a@b.com' }
    for (let i = 0; i < MAX_FIELDS - 1; i++) body[`c${i}`] = 'x'
    expect(fail(body)).toBe('SIN_ERROR')
  })

  it('rechaza un nombre de campo demasiado largo', () => {
    expect(fail({ email: 'a@b.com', ['k'.repeat(MAX_KEY_LENGTH + 1)]: 'x' })).toContain('nombre de un campo')
  })

  it('rechaza un campo sin nombre', () => {
    expect(fail({ email: 'a@b.com', '  ': 'x' })).toContain('sin nombre')
  })

  it('rechaza un valor demasiado largo', () => {
    expect(fail({ email: 'a@b.com', Mensaje: 'x'.repeat(MAX_VALUE_LENGTH + 1) })).toContain('supera')
  })

  it('acepta un valor de exactamente MAX_VALUE_LENGTH', () => {
    expect(fail({ email: 'a@b.com', Mensaje: 'x'.repeat(MAX_VALUE_LENGTH) })).toBe('SIN_ERROR')
  })

  it('rechaza un cuerpo total demasiado grande aunque cada campo sea válido', () => {
    const body: Record<string, string> = { email: 'a@b.com' }
    for (let i = 0; i < 15; i++) body[`c${i}`] = 'x'.repeat(MAX_VALUE_LENGTH)
    expect(fail(body)).toContain('demasiado grande')
  })

  it('convierte números y booleanos a texto', () => {
    const form = parseFormBody({ email: 'a@b.com', Edad: 30, Acepta: true, Descuento: false })
    expect(form.fields.find((f) => f.label === 'Edad')?.value).toBe('30')
    expect(form.fields.find((f) => f.label === 'Acepta')?.value).toBe('true')
    expect(form.fields.find((f) => f.label === 'Descuento')?.value).toBe('false')
  })

  it.each([{ a: 1 }, ['x', 'y']])('rechaza valores que son objetos o listas (%j)', (value) => {
    expect(fail({ email: 'a@b.com', Campo: value })).toContain('deben ser texto')
  })

  it('omite los campos vacíos y los nulos', () => {
    const form = parseFormBody({ email: 'a@b.com', Teléfono: '', Notas: '   ', Otro: null })
    expect(form.fields.map((f) => f.label)).toEqual(['email'])
  })

  it('no muestra los campos reservados (empiezan por _ o es el token de Turnstile)', () => {
    const form = parseFormBody({
      email: 'a@b.com',
      _interno: 'x',
      _form: 'contacto',
      'cf-turnstile-response': 'token',
    })
    expect(form.fields.map((f) => f.label)).toEqual(['email'])
  })

  it('un campo reservado no se valida por tipo (el token puede ser cualquier cosa)', () => {
    expect(fail({ email: 'a@b.com', _meta: { a: 1 } })).toBe('SIN_ERROR')
  })
})

describe('parseFormBody: _form', () => {
  it.each([
    ['contacto', 'contacto'],
    ['  presupuesto  ', 'presupuesto'],
    ['Reserva de mesa', 'Reserva de mesa'],
    ['formulario_1-a', 'formulario_1-a'],
    ['Información', 'Información'],
  ])('acepta %j', (raw, esperado) => {
    expect(parseFormBody({ email: 'a@b.com', _form: raw }).formName).toBe(esperado)
  })

  it.each([
    '<script>',
    'a\nb',
    'con "comillas"',
    'a'.repeat(MAX_FORM_NAME_LENGTH + 1),
    '',
    '   ',
    123,
    ['x'],
    null,
  ])('lo ignora si no es válido (%j)', (raw) => {
    expect(parseFormBody({ email: 'a@b.com', _form: raw }).formName).toBeNull()
  })

  it('es null si no se envía', () => {
    expect(parseFormBody({ email: 'a@b.com' }).formName).toBeNull()
  })
})

describe('buildOwnerEmail', () => {
  it('va a todos los propietarios, desde el remitente del cliente y con replyTo del usuario', () => {
    const owner = buildOwnerEmail(client, forms, parseFormBody(valid))
    expect(owner.from).toBe(forms.from)
    expect(owner.to).toEqual(client.owners)
    expect(owner.replyTo).toBe('ana@ejemplo.com')
  })

  it('incluye todos los datos en texto y en HTML', () => {
    const owner = buildOwnerEmail(client, forms, parseFormBody(valid))
    expect(owner.text).toContain('Nombre: Ana Pérez')
    expect(owner.text).toContain('Mensaje: Quisiera un presupuesto.')
    expect(owner.html).toContain('Ana Pérez')
    expect(owner.html).toContain('Teléfono')
  })

  it('el asunto es fijo y no contiene datos del usuario', () => {
    const owner = buildOwnerEmail(client, forms, parseFormBody(valid))
    expect(owner.subject).toBe('Nuevo mensaje de formulario - cliente-a')
    expect(owner.subject).not.toContain('Ana')
  })

  it('incluye el nombre del formulario (saneado) en asunto y cuerpo', () => {
    const owner = buildOwnerEmail(client, forms, parseFormBody({ ...valid, _form: 'presupuesto' }))
    expect(owner.subject).toBe('Nuevo mensaje (presupuesto) - cliente-a')
    expect(owner.text).toContain('formulario "presupuesto"')
  })

  it('un _form malicioso no llega al asunto', () => {
    const owner = buildOwnerEmail(client, forms, parseFormBody({ ...valid, _form: 'x\nBcc: a@b.com' }))
    expect(owner.subject).toBe('Nuevo mensaje de formulario - cliente-a')
    expect(owner.subject).not.toMatch(/[\r\n]/)
  })

  it('escapa el HTML de nombres de campo y valores', () => {
    const owner = buildOwnerEmail(
      client,
      forms,
      parseFormBody({
        email: 'a@b.com',
        '<b>Campo</b>': '<script>alert(1)</script> & "comillas"',
      }),
    )
    expect(owner.html).not.toContain('<script>')
    expect(owner.html).not.toContain('<b>Campo</b>')
    expect(owner.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;comillas&quot;')
    expect(owner.html).toContain('&lt;b&gt;Campo&lt;/b&gt;')
  })

  it('conserva los saltos de línea en el HTML como <br>', () => {
    const owner = buildOwnerEmail(client, forms, parseFormBody({ email: 'a@b.com', Mensaje: 'línea 1\nlínea 2' }))
    expect(owner.html).toContain('línea 1<br>línea 2')
  })

  it('no incluye campos reservados ni vacíos', () => {
    const owner = buildOwnerEmail(
      client,
      forms,
      parseFormBody({ ...valid, Notas: '', _interno: 'secreto', 'cf-turnstile-response': 'tok' }),
    )
    expect(owner.text).not.toContain('Notas')
    expect(owner.text).not.toContain('secreto')
    expect(owner.html).not.toContain('tok')
  })
})

describe('buildConfirmationEmail', () => {
  it('va solo al usuario, desde el remitente del cliente, con su plantilla', () => {
    const conf = buildConfirmationEmail(forms, parseFormBody(valid))
    expect(conf.from).toBe(forms.from)
    expect(conf.to).toBe('ana@ejemplo.com')
    expect(conf.subject).toBe('Hemos recibido tu solicitud')
    expect(conf.text).toBe(forms.confirmation.text)
  })

  it('no contiene texto libre del usuario', () => {
    const conf = buildConfirmationEmail(
      forms,
      parseFormBody({ ...valid, Mensaje: 'TEXTO_DEL_USUARIO_UNICO', _form: 'FORM_UNICO' }),
    )
    const todo = `${conf.subject}${conf.text}${conf.html}`
    expect(todo).not.toContain('TEXTO_DEL_USUARIO_UNICO')
    expect(todo).not.toContain('FORM_UNICO')
    expect(todo).not.toContain('Ana')
  })

  it('convierte la plantilla en párrafos HTML escapados', () => {
    const conf = buildConfirmationEmail(
      { ...forms, confirmation: { subject: 's', text: 'Hola <b>\n\nAdiós' } },
      parseFormBody(valid),
    )
    expect(conf.html).toBe('<p>Hola &lt;b&gt;</p><p>Adiós</p>')
  })

  it('deja el asunto en una sola línea', () => {
    const conf = buildConfirmationEmail(
      { ...forms, confirmation: { subject: 'Hola\r\nBcc: x@y.com', text: 't' } },
      parseFormBody(valid),
    )
    expect(conf.subject).not.toMatch(/[\r\n]/)
  })
})

describe('buildFormEmails', () => {
  it('valida y devuelve formulario y los dos correos', () => {
    const res = buildFormEmails(client, forms, valid)
    expect(res.form.email).toBe('ana@ejemplo.com')
    expect(res.owner.to).toEqual(client.owners)
    expect(res.confirmation.to).toBe('ana@ejemplo.com')
  })

  it('lanza FormError si el cuerpo no es válido', () => {
    expect(() => buildFormEmails(client, forms, { Nombre: 'Ana' })).toThrow(FormError)
  })
})

describe('escapeHtml', () => {
  it('escapa & < > " y \'', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })
})

describe('getTurnstileToken', () => {
  it('devuelve el token de cf-turnstile-response', () => {
    expect(getTurnstileToken({ email: 'a@b.com', 'cf-turnstile-response': 'tok123' })).toBe('tok123')
  })

  it('recorta espacios', () => {
    expect(getTurnstileToken({ 'cf-turnstile-response': '  tok  ' })).toBe('tok')
  })

  it.each([
    [{}],
    [{ 'cf-turnstile-response': '' }],
    [{ 'cf-turnstile-response': '   ' }],
    [{ 'cf-turnstile-response': 123 }],
    [{ 'cf-turnstile-response': { a: 1 } }],
    [null],
    [['x']],
    ['texto'],
  ])('devuelve null si falta o no es texto (%j)', (body) => {
    expect(getTurnstileToken(body)).toBeNull()
  })

  it('el token no aparece en los correos', () => {
    const { owner, confirmation } = buildFormEmails(client, forms, { ...valid, 'cf-turnstile-response': 'TOKEN_UNICO' })
    expect(JSON.stringify([owner, confirmation])).not.toContain('TOKEN_UNICO')
  })
})
