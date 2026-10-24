import { useEffect, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { api, Release } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, Modal, PageHead, Switch } from '../../app/ui'

/** App releases for automatic updates of installed copies. Each upload is signed with the licence key. */
export default function Releases() {
  const { toast } = useApp()
  const [list, setList] = useState<Release[]>([])
  const [up, setUp] = useState(false)
  const [version, setVersion] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { api.platform.releases().then(setList) }, [])
  const upload = async () => {
    const f = file.current?.files?.[0]
    if (!f) return toast('Choose the .zip from build-installer.ps1', true)
    setBusy(true)
    try { setList(await api.platform.uploadRelease(version.trim(), notes, f)); setUp(false); setVersion(''); setNotes(''); toast('Release published') }
    catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return (
    <>
      <PageHead title="App releases" sub="Installed copies that are online find, verify and install the newest published version.">
        <button className="btn" onClick={() => setUp(true)}><Upload size={16} /> Publish a version</button>
      </PageHead>
      <DataTable rows={list} rowKey={r => String(r.id)} storageKey="platform-releases" exportName="releases"
        columns={[
          { key: 'version', label: 'Version', render: r => <b>{r.version}</b> },
          { key: 'created_at', label: 'Published', type: 'date', render: r => fmtDate(r.created_at) },
          { key: 'size_bytes', label: 'Size (MB)', type: 'number', value: r => Math.round(r.size_bytes / 104857.6) / 10 },
          { key: 'notes', label: 'What\'s new' },
          { key: 'sha256', label: 'SHA-256', hidden: true },
          { key: 'published', label: 'Offered', type: 'enum', value: r => r.published ? 'Yes' : 'No',
            render: r => <span onClick={e => e.stopPropagation()}><Switch checked={r.published} onChange={async v => setList(await api.platform.publishRelease(r.id, v))} /></span> },
        ]} />
      {up && (
        <Modal title="Publish a version" onClose={() => setUp(false)} footer={<><button className="btn secondary" onClick={() => setUp(false)}>Cancel</button><button className="btn" disabled={busy || !/^\d+\.\d+\.\d+$/.test(version)} onClick={upload}>{busy ? 'Uploading…' : 'Publish'}</button></>}>
          <div className="stack" style={{ gap: 10 }}>
            <label className="field">Version (as built, e.g. 1.4.0)<input value={version} onChange={e => setVersion(e.target.value)} autoFocus /></label>
            <label className="field">What's new<textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} /></label>
            <label className="field">MedFlow-x.y.z-windows.zip<input ref={file} type="file" accept=".zip" /></label>
          </div>
        </Modal>
      )}
    </>
  )
}
