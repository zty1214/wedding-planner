import ResponsiveEditor from '../fusion/ResponsiveEditor'
import FusionNotesEditor from '../fusion/FusionNotesEditor'
import { useState, useRef } from 'react'
import { useWeddingStore, useFusionMode } from '../fusion/PageContext'
import { NOTE_CATEGORIES } from '../types'
import { Plus, Trash2, ImagePlus, X, StickyNote } from 'lucide-react'

export default function NotesPage() {
  const fusion = useFusionMode()
  const { notes, addNote, updateNote, removeNote } = useWeddingStore()
  const [noteSearch, setNoteSearch] = useState('')
  const [activeTab, setActiveTab] = useState<string>(NOTE_CATEGORIES[0])
  const [showEditor, setShowEditor] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [images, setImages] = useState<string[]>([])
  const opener = useRef<HTMLElement | null>(null)
  function closeEditor() {
    setShowEditor(false); setEditingId(null)
    requestAnimationFrame(() => { if (opener.current?.isConnected) { opener.current.scrollIntoView({ block: 'nearest' }); opener.current.focus() } })
  }
  const fileRef = useRef<HTMLInputElement>(null)

  const categories = fusion ? [...new Set([...NOTE_CATEGORIES, ...notes.map(note => note.category)])] : NOTE_CATEGORIES
  const selectedCategory = categories.includes(activeTab) ? activeTab : categories[0]
  const needle = noteSearch.trim().toLocaleLowerCase()
  const filteredNotes = notes.filter(n => needle
    ? [n.title, n.content].some(text => text.toLocaleLowerCase().includes(needle))
    : n.category === selectedCategory)

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    Array.from(files).forEach((file) => {
      const reader = new FileReader()
      reader.onload = () => {
        setImages((prev) => [...prev, reader.result as string])
      }
      reader.readAsDataURL(file)
    })
    e.target.value = ''
  }

  const handlePublish = async () => {
    if (!title.trim() && !content.trim()) return
    const saved = editingId
      ? await updateNote(editingId, { category: activeTab, title: title.trim(), content: content.trim(), images })
      : await addNote(activeTab, title.trim(), content.trim(), images)
    if (saved === false) return
    setEditingId(null)
    setTitle('')
    setContent('')
    setImages([])
    setShowEditor(false)
  }

  return (
    <div className={`${fusion ? 'planner-page planner-notes ' : ''}h-full min-w-0 [overflow-wrap:anywhere] overflow-y-auto sm:flex sm:flex-col p-3 sm:p-6 max-w-3xl mx-auto`}>
      {fusion && <div className="mb-6"><h2>备婚笔记</h2><p className="planner-description">记下灵感、决定与待办，让准备有条不紊。</p></div>}
      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 mb-6">
        {categories.map((cat) => (
          <button
            key={cat}
            aria-pressed={!needle && selectedCategory === cat}
            onClick={() => { setActiveTab(cat); setNoteSearch('') }}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              !needle && selectedCategory === cat
                ? 'bg-[#d4728a] text-white'
                : 'bg-white text-gray-600 border border-gray-200 hover:border-[#f0c4d0]'
            }`}
          >
            {cat}
          </button>
        ))}
        <button
          data-note-editor-switch
          onClick={event => { opener.current = event.currentTarget; setEditingId(null); setTitle(''); setContent(''); setImages([]); setShowEditor(true) }}
          className="ml-auto flex shrink-0 items-center gap-1.5 px-4 py-2 bg-[#d4728a] text-white rounded-lg text-sm font-medium hover:bg-[#b85a72] transition-colors"
        >
          <Plus className="w-4 h-4" /> 写笔记
        </button>
      </div>

      {fusion && <input type="search" aria-label="搜索全部笔记" placeholder="搜索全部笔记的标题或正文"
        value={noteSearch} onChange={event => setNoteSearch(event.target.value)}
        className="w-full mb-3 rounded-lg border px-3 py-2 text-sm" />}

      {/* Editor */}
      {showEditor && fusion && <ResponsiveEditor label={editingId ? '编辑笔记' : '写笔记'} open><FusionNotesEditor key={editingId ?? 'new'} category={selectedCategory} categories={categories} noteId={editingId} onClose={closeEditor} onPublished={category => { setActiveTab(category); setNoteSearch(''); closeEditor() }} /></ResponsiveEditor>}
      {showEditor && !fusion && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 mb-6 shadow-sm">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="标题（选填）"
            className="w-full text-base font-medium text-gray-800 placeholder-gray-300 border-none outline-none mb-3"
          />
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={`记录关于「${activeTab}」的想法、对比、感受...`}
            rows={4}
            className="w-full text-sm text-gray-700 placeholder-gray-300 border-none outline-none resize-none"
          />

          {/* Image previews */}
          {images.length > 0 && (
            <div className="flex gap-2 mt-3 flex-wrap">
              {images.map((img, i) => (
                <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden group">
                  <img src={img} className="w-full h-full object-cover" />
                  <button
                    onClick={() => setImages(images.filter((_, idx) => idx !== i))}
                    className="absolute top-1 right-1 p-0.5 bg-black/50 rounded-full text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-gray-100">
            <button
              disabled={fusion}
              title={fusion ? '当前主流程保存文本笔记，图片附件暂未接入' : '添加图片'}
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-500 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
            >
              <ImagePlus className="w-4 h-4" /> 添加图片
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleImageSelect}
              className="hidden"
            />
            <div className="ml-auto flex gap-2">
              <button
                onClick={() => { setEditingId(null); setShowEditor(false); setTitle(''); setContent(''); setImages([]) }}
                className="px-4 py-1.5 text-sm text-gray-500 hover:text-gray-700 transition-colors"
              >
                取消
              </button>
              <button
                onClick={handlePublish}
                className="px-4 py-1.5 bg-[#d4728a] text-white text-sm rounded-lg font-medium hover:bg-[#b85a72] transition-colors"
              >
                {editingId ? '保存修改' : '发布'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notes list */}
      <div className="flex-1 overflow-y-auto space-y-4">
        {filteredNotes.length === 0 && (
          <div className="text-center py-16">
            <StickyNote className="w-12 h-12 text-gray-200 mx-auto mb-3" />
            <p className="text-gray-400 text-sm">
              {needle ? '没有匹配的笔记' : `还没有关于「${selectedCategory}」的笔记`}
            </p>
            {!needle && <p className="text-gray-300 text-xs mt-1">点击“写笔记”开始记录</p>}
          </div>
        )}
        {filteredNotes.map((note) => (
          <div key={note.id} className="bg-white rounded-xl border border-gray-100 p-4 group">
            <div className="flex items-start justify-between gap-2">
              {note.title && (
                <h3 className="min-w-0 flex-1 [overflow-wrap:anywhere] text-sm font-semibold text-gray-800 mb-1">{note.title}</h3>
              )}
              {fusion && <button data-note-editor-switch className="shrink-0 ml-auto text-sm text-rose-600 px-2" onClick={event => { opener.current = event.currentTarget; setEditingId(note.id); setTitle(note.title); setContent(note.content); setImages([]); setShowEditor(true) }}>编辑</button>}
              <button
                aria-label="删除笔记"
                onClick={() => { if (confirm(`删除笔记“${note.title || '无标题'}”？正文将一并移除。`)) removeNote(note.id) }}
                className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1 text-gray-300 hover:text-red-500 transition-all ml-auto shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
            {needle && <p className="text-xs text-gray-500">{note.category}</p>}
            {note.content && (
              <p className="[overflow-wrap:anywhere] text-sm text-gray-600 whitespace-pre-wrap leading-relaxed">{note.content}</p>
            )}
            {note.images.length > 0 && (
              <div className="flex gap-2 mt-3 flex-wrap">
                {note.images.map((img, i) => (
                  <img
                    key={i}
                    src={img}
                    className="w-24 h-24 object-cover rounded-lg border border-gray-100"
                  />
                ))}
              </div>
            )}
            <div className="text-xs text-gray-300 mt-3">
              {new Date(note.createdAt).toLocaleString('zh-CN', {
                month: 'long',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
