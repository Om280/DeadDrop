import { FolderPlus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toHash, type LibraryFilter } from '../../app/routes'
import type { FileFilter } from '../../backend/types'
import { Page, SegmentedControl } from '../../components/editorial'
import { EmptyState } from '../../components/EmptyState'
import { Button } from '../../components/ui'
import { dateFilter } from '../files/fileSearch'
import { FilesSearch } from '../files/FilesSearch'
import { useFolders } from './folders'
import { addFolderFlow } from './useAddFolder'
import './LibraryView.css'

export const LIBRARY_COPY: Record<LibraryFilter, { title: string; what: string }> = {
  all: { title: 'All files', what: 'Every indexed file, newest first.' },
  documents: { title: 'Documents', what: 'PDF, Word, text and slides.' },
  images: { title: 'Images', what: 'Screenshots and photos, searchable through their OCR text.' },
  code: { title: 'Code', what: 'Python, JavaScript, TypeScript, C, C++ and Java source.' },
  recent: { title: 'Recent', what: 'Files modified in the last 30 days.' },
}

const FILTERS = (Object.keys(LIBRARY_COPY) as LibraryFilter[]).map((f) => [f, LIBRARY_COPY[f].title] as const)

const BASE: Record<LibraryFilter, () => FileFilter[]> = {
  all: () => [],
  documents: () => (['pdf', 'document', 'text', 'presentation'] as const).map((value) => ({ kind: 'type', value })),
  images: () => [{ kind: 'type', value: 'image' }],
  code: () => [{ kind: 'type', value: 'code' }],
  recent: () => [dateFilter('30d')],
}

/** Browsing by type: the same list, detail and reader as Search, with the type chosen here and no words typed. */
export function LibraryView({ filter }: { filter: LibraryFilter }) {
  const folders = useFolders()
  const [input, setInput] = useState('')
  const base = useMemo(() => BASE[filter](), [filter])
  if (folders.length > 0)
    return (
      <div className="ws-shell">
        <div className="ws-modebar">
          <SegmentedControl
            label="File type"
            value={filter}
            options={FILTERS}
            onChange={(f) => {
              location.hash = toHash({ name: 'library', filter: f })
            }}
          />
        </div>
        <div className="ws-body">
          <FilesSearch key={filter} input={input} setInput={setInput} base={base} heading={LIBRARY_COPY[filter].what} />
        </div>
      </div>
    )
  return (
    <Page title="Library" className="lib" note={LIBRARY_COPY[filter].what}>
      <div className="lib-body">
        <EmptyState
          title="Nothing is indexed yet"
          actions={
            <Button variant="primary" icon={<FolderPlus />} onClick={addFolderFlow}>
              Add folder
            </Button>
          }
        >
          <p>Files appear here after DeadDrop has read a folder you chose.</p>
        </EmptyState>
      </div>
    </Page>
  )
}
