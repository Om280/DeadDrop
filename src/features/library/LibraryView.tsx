import { FolderPlus } from 'lucide-react'
import type { LibraryFilter } from '../../app/routes'
import { EmptyState } from '../../components/EmptyState'
import { Button } from '../../components/ui'
import { useFolders } from './folders'
import { addFolderFlow } from './useAddFolder'
import './LibraryView.css'

export const LIBRARY_COPY: Record<LibraryFilter, { title: string; what: string; mark: [number, number] }> = {
  all: { title: 'All files', what: 'Every indexed file, newest first.', mark: [7, 3] },
  documents: { title: 'Documents', what: 'PDF, Word, Markdown and text files.', mark: [2, 1] },
  images: { title: 'Images', what: 'Screenshots and photos, searchable through their OCR text.', mark: [10, 2] },
  code: { title: 'Code', what: 'Python, JavaScript, TypeScript, C, C++ and Java source.', mark: [4, 4] },
  recent: { title: 'Recent', what: 'Files modified or opened in the last 30 days.', mark: [9, 4] },
}

/** Browsing by type. Lists real index rows once the indexer exists; until then, says so. */
export function LibraryView({ filter }: { filter: LibraryFilter }) {
  const folders = useFolders()
  const c = LIBRARY_COPY[filter]
  return (
    <div className="lib">
      <header className="lib-head">
        <h1>{c.title}</h1>
        <p>{c.what}</p>
      </header>
      <div className="lib-body">
        {folders.length === 0 ? (
          <EmptyState
            title="Nothing is indexed yet"
            mark={c.mark}
            actions={
              <Button variant="primary" icon={<FolderPlus />} onClick={addFolderFlow}>
                Add folder
              </Button>
            }
          >
            <p>Files appear here after DeadDrop has read a folder you chose.</p>
          </EmptyState>
        ) : (
          <EmptyState title="Browsing by type is not built yet" mark={c.mark}>
            <p>
              {folders.reduce((n, f) => n + f.files, 0).toLocaleString('en-US')} files from {folders.length} {folders.length === 1 ? 'folder are' : 'folders are'} in the
              index and can be found with Search. This list view is the next UI step.
            </p>
          </EmptyState>
        )}
      </div>
    </div>
  )
}
