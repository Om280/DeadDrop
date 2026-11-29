import { SegmentedControl } from '../../components/editorial'
import { modeStore, MODE_OPTIONS, useSearchMode } from './mode'
import './FilesSearch.css'

export function ModeSwitch() {
  return <SegmentedControl label="Search mode" value={useSearchMode()} options={MODE_OPTIONS} onChange={modeStore.set} />
}
