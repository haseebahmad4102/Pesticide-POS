import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { fromPaisa, num, qty, toPaisa } from '../lib/format'
import { Badge, Button, Field, Modal, Page, Table, TextField, useAction, useLoad } from '../components/ui'
import { printDocument, savePdf } from '../print/print'
import { barcodeLabels } from '../print/documents'

const UNITS = ['Bottle', 'Pack', 'Bag', 'Can', 'Drum', 'Piece', 'Kg', 'Litre']

// Shrinks a picture before storing it in the database.
async function thumbnail(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82)
}

export function Products() {
  const { t, pick, money, can, toast, confirm } = useApp()
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState(0)
  const [editing, setEditing] = useState<any>(null)
  const [labels, setLabels] = useState<any>(null)
  const [rows, reload] = useLoad<any[]>(() => call('products.list', { search, category_id: category }), [], [search, category])
  const [categories, reloadCategories] = useLoad<any[]>(() => call('categories.list'), [])
  const [, run] = useAction()
  const editable = can('products.edit')

  const remove = async (p: any) => {
    if (!(await confirm(t('confirm_delete', pick(p.name_en, p.name_ur))))) return
    run(async () => {
      await call('products.delete', { id: p.id })
      toast(t('deleted'))
      await reload()
    })
  }

  return (
    <Page title={t('nav_products')} actions={editable && <Button onClick={() => setEditing({})}>+ {t('add_product')}</Button>}>
      <div className="mb-3 flex flex-wrap gap-3">
        <TextField className="min-w-72 flex-1" label={t('search')} value={search} onChange={setSearch} placeholder={t('product_search_hint')} autoFocus />
        <Field label={t('category')}>
          <select className="input" value={category} onChange={(e) => setCategory(Number(e.target.value))}>
            <option value={0}>{t('all')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {pick(c.name_en, c.name_ur)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {rows.length === 1000 && <p className="mb-2 text-sm text-amber-600">{t('showing_first', '1000')}</p>}
      <Table
        rows={rows}
        columns={[
          { header: '', cell: (p) => (p.image ? <img src={p.image} alt="" className="h-10 w-10 object-contain" /> : null) },
          {
            header: t('product'),
            cell: (p) => (
              <>
                <div className="font-medium">{pick(p.name_en, p.name_ur)}</div>
                <div className="ltr text-xs text-slate-500">{p.barcode}</div>
              </>
            ),
          },
          { header: t('brand'), cell: (p) => p.brand },
          { header: t('category'), cell: (p) => pick(p.category_en, p.category_ur) },
          {
            header: t('active_ingredient'),
            cell: (p) => (
              <span className="ltr">
                {p.active_ingredient} {p.concentration}
              </span>
            ),
          },
          {
            header: t('stock'),
            end: true,
            cell: (p) => (
              <Badge tone={p.sellable <= 0 ? 'red' : p.sellable <= p.reorder_level ? 'amber' : 'green'}>
                {qty(p.stock)} {p.unit}
              </Badge>
            ),
          },
          { header: t('expiry_date'), cell: (p) => <span className="ltr">{p.next_expiry ?? '—'}</span> },
          { header: t('selling_price'), end: true, cell: (p) => <span className="ltr">{money(p.selling_price)}</span> },
          {
            header: t('actions'),
            cell: (p) => (
              <div className="flex gap-1">
                <Button small variant="secondary" onClick={() => setLabels(p)}>
                  {t('labels')}
                </Button>
                {editable && (
                  <>
                    <Button small onClick={() => setEditing(p)}>
                      {t('edit')}
                    </Button>
                    <Button small variant="danger" onClick={() => remove(p)}>
                      {t('delete')}
                    </Button>
                  </>
                )}
              </div>
            ),
          },
        ]}
      />
      {editing && (
        <ProductForm
          product={editing}
          categories={categories}
          reloadCategories={reloadCategories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      )}
      {labels && <LabelDialog product={labels} onClose={() => setLabels(null)} />}
    </Page>
  )
}

function ProductForm({
  product,
  categories,
  reloadCategories,
  onClose,
  onSaved,
}: {
  product: any
  categories: any[]
  reloadCategories: () => void
  onClose: () => void
  onSaved: () => void
}) {
  const { t, pick, toast, fail } = useApp()
  const [f, setF] = useState({
    name_en: product.name_en ?? '',
    name_ur: product.name_ur ?? '',
    brand: product.brand ?? '',
    category_id: product.category_id ?? 0,
    active_ingredient: product.active_ingredient ?? '',
    concentration: product.concentration ?? '',
    unit: product.unit ?? 'Bottle',
    barcode: product.barcode ?? '',
    purchase_price: fromPaisa(product.purchase_price),
    selling_price: fromPaisa(product.selling_price),
    tax_rate: String(product.tax_rate ?? ''),
    reorder_level: String(product.reorder_level ?? ''),
    image: product.image ?? '',
    batch_no: '',
    mfg_date: '',
    expiry_date: '',
    opening_qty: '',
  })
  const [newCategory, setNewCategory] = useState<{ name_en: string; name_ur: string } | null>(null)
  const [busy, run] = useAction()
  const set = (key: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [key]: v }))

  const save = () =>
    run(async () => {
      await call('products.save', {
        ...f,
        id: product.id ?? 0,
        category_id: Number(f.category_id),
        purchase_price: toPaisa(f.purchase_price),
        selling_price: toPaisa(f.selling_price),
        tax_rate: num(f.tax_rate),
        reorder_level: num(f.reorder_level),
        opening_qty: num(f.opening_qty),
      })
      toast(t('saved'))
      onSaved()
    })

  const addCategory = () =>
    run(async () => {
      const { id } = await call('categories.save', newCategory!)
      setNewCategory(null)
      reloadCategories()
      setF((s) => ({ ...s, category_id: id }))
    })

  return (
    <Modal
      wide
      title={product.id ? t('edit_product') : t('add_product')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button onClick={save} disabled={busy}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <TextField label={`${t('name_en')} *`} value={f.name_en} onChange={set('name_en')} autoFocus />
        <Field label={t('name_ur')}>
          <input className="input urdu" dir="rtl" lang="ur" value={f.name_ur} onChange={(e) => set('name_ur')(e.target.value)} />
        </Field>
        <TextField label={t('brand')} value={f.brand} onChange={set('brand')} />
        <Field label={t('category')}>
          <div className="flex gap-2">
            <select className="input" value={f.category_id} onChange={(e) => set('category_id')(e.target.value)}>
              <option value={0}>—</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {pick(c.name_en, c.name_ur)}
                </option>
              ))}
            </select>
            <Button variant="secondary" title={t('add_category')} onClick={() => setNewCategory({ name_en: '', name_ur: '' })}>
              +
            </Button>
          </div>
        </Field>
        <TextField label={t('active_ingredient')} value={f.active_ingredient} onChange={set('active_ingredient')} />
        <TextField label={t('concentration')} value={f.concentration} onChange={set('concentration')} />
        <Field label={t('unit')}>
          <input className="input" list="units" value={f.unit} onChange={(e) => set('unit')(e.target.value)} />
          <datalist id="units">
            {UNITS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </Field>
        <TextField label={t('barcode')} value={f.barcode} onChange={set('barcode')} placeholder={t('barcode_auto')} />
        <TextField label={t('purchase_price')} type="number" value={f.purchase_price} onChange={set('purchase_price')} />
        <TextField label={t('selling_price')} type="number" value={f.selling_price} onChange={set('selling_price')} />
        <TextField label={t('tax_rate')} type="number" value={f.tax_rate} onChange={set('tax_rate')} />
        <TextField label={t('reorder_level')} type="number" value={f.reorder_level} onChange={set('reorder_level')} />
        <Field label={t('image')} className="sm:col-span-2">
          <div className="flex items-center gap-3">
            <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && thumbnail(e.target.files[0]).then(set('image')).catch(fail)} />
            {f.image && (
              <>
                <img src={f.image} alt="" className="h-16 w-16 object-contain" />
                <Button small variant="ghost" onClick={() => set('image')('')}>
                  {t('remove_image')}
                </Button>
              </>
            )}
          </div>
        </Field>
      </div>

      {newCategory && (
        <div className="card mt-3 flex flex-wrap items-end gap-3 p-3">
          <TextField label={t('name_en')} value={newCategory.name_en} onChange={(v) => setNewCategory({ ...newCategory, name_en: v })} />
          <TextField label={t('name_ur')} value={newCategory.name_ur} onChange={(v) => setNewCategory({ ...newCategory, name_ur: v })} />
          <Button onClick={addCategory}>{t('add_category')}</Button>
          <Button variant="ghost" onClick={() => setNewCategory(null)}>
            {t('cancel')}
          </Button>
        </div>
      )}

      <h3 className="mb-2 mt-5 font-semibold">{t('new_batch_section')}</h3>
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label={t('batch_no')} value={f.batch_no} onChange={set('batch_no')} placeholder={product.last_batch ?? ''} />
        <TextField label={t('mfg_date')} type="date" value={f.mfg_date} onChange={set('mfg_date')} />
        <TextField label={t('expiry_date')} type="date" value={f.expiry_date} onChange={set('expiry_date')} />
        <TextField label={t('opening_qty')} type="number" value={f.opening_qty} onChange={set('opening_qty')} />
      </div>
    </Modal>
  )
}

function LabelDialog({ product, onClose }: { product: any; onClose: () => void }) {
  const { t, pick, settings } = useApp()
  const [count, setCount] = useState('10')
  const [type, setType] = useState<'code128' | 'qr'>('code128')
  const [showPrice, setShowPrice] = useState(true)
  const [busy, run] = useAction()

  const make = (output: 'print' | 'pdf') =>
    run(async () => {
      const n = Math.max(1, Math.min(500, Math.floor(num(count))))
      // Code 128 can only encode plain ASCII characters.
      const kind = /^[\x20-\x7e]+$/.test(product.barcode) ? type : 'qr'
      const html = await barcodeLabels(product, n, kind, showPrice, settings)
      if (output === 'print') await printDocument(html, { kind: 'labels' })
      else await savePdf(html, `labels-${product.barcode}`, 'labels')
    })

  return (
    <Modal
      title={`${t('labels')} — ${pick(product.name_en, product.name_ur)}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={() => make('pdf')} disabled={busy}>
            {t('save_pdf')}
          </Button>
          <Button onClick={() => make('print')} disabled={busy}>
            {t('print')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={t('label_count')} type="number" value={count} onChange={setCount} autoFocus />
        <Field label={t('label_type')}>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as 'code128' | 'qr')}>
            <option value="code128">Code 128</option>
            <option value="qr">QR</option>
          </select>
        </Field>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
          {t('show_price')}
        </label>
      </div>
    </Modal>
  )
}
