import { FolderPlus } from 'lucide-react'
import { toHash, type LibraryFilter } from '../../app/routes'
import { Page, SegmentedControl } from '../../components/editorial'
import { EmptyState } from '../../components/EmptyState'
import { Button } from '../../components/ui'
import { useFolders } from './folders'
import { addFolderFlow } from './useAddFolder'
import './LibraryView.css'

export const LIBRARY_COPY: Record<LibraryFilter, { title: string; what: string }> = {
  all: { title: 'All files', what: 'Every indexed file, newest first.' },
  documents: { title: 'Documents', what: 'PDF, Word, Markdown and text files.' },
  images: { title: 'Images', what: 'Screenshots and photos, searchable through their OCR text.' },
  code: { title: 'Code', what: 'Python, JavaScript, TypeScript, C, C++ and Java source.' },
  recent: { title: 'Recent', what: 'Files modified or opened in the last 30 days.' },
}

const FILTERS = (Object.keys(LIBRARY_COPY) as LibraryFilter[]).map((f) => [f, LIBRARY_COPY[f].title] as const)

/** Browsing by type. Lists real index rows once the indexer exists; until then, says so. */
export function LibraryView({ filter }: { filter: LibraryFilter }) {
  const folders = useFolders()
  const c = LIBRARY_COPY[filter]
  return (
    <Page title="Library" className="lib">
      <div className="lib-head">
        <SegmentedControl
          label="File type"
          value={filter}
          options={FILTERS}
          onChange={(f) => {
            location.hash = toHash({ name: 'library', filter: f })
          }}
        />
        <p>{c.what}</p>
      </div>
      <div className="lib-body">
        {folders.length === 0 ? (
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
        ) : (
          <EmptyState title="Browsing by type is not built yet">
            <p>
              {folders.reduce((n, f) => n + f.files, 0).toLocaleString('en-US')} files from {folders.length} {folders.length === 1 ? 'folder are' : 'folders are'} in the
              index and can be found with Search. This list view is the next UI step.
            </p>
          </EmptyState>
        )}
      </div>
    </Page>
  )
}
