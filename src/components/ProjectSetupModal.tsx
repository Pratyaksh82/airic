import React, { useRef, useState } from 'react';
import { Code2, Sparkles, X, Upload, FileCode } from 'lucide-react';
import {
  ProjectArtifact,
  SAMPLE_PROJECTS,
  buildLocalConceptGraph
} from '../engines/conceptGraph';

interface ProjectSetupModalProps {
  activeProject: ProjectArtifact;
  onSelectProject: (project: ProjectArtifact) => void;
  onClose: () => void;
}

export const ProjectSetupModal: React.FC<ProjectSetupModalProps> = ({
  activeProject,
  onSelectProject,
  onClose
}) => {
  const [customTitle, setCustomTitle] = useState('');
  const [customText, setCustomText] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setUploadedFileName(file.name);
    if (!customTitle.trim()) {
      setCustomTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    setCustomText(text.slice(0, 12000));
  };

  const handleCustomIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customText.trim()) return;
    setLoading(true);
    const localGraph = buildLocalConceptGraph(customTitle, customText);

    try {
      const resp = await fetch('/api/viva/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: localGraph.title, rawText: customText })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data?.nodes) && data.nodes.length > 0) {
          onSelectProject({
            ...localGraph,
            nodes: data.nodes
          });
          setLoading(false);
          onClose();
          return;
        }
      }
    } catch {
      // Fallback cleanly to deterministic local concept graph
    }

    onSelectProject(localGraph);
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Load Project for Defense">
      <div className="modal-card wide">
        <div className="modal-top-row">
          <div>
            <div className="badge-pill purple">
              <Code2 size={14} />
              <span>Zero-Repeat Project Defense Loader</span>
            </div>
            <h2>Select Sample or Upload Code / README</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="sample-grid three-col">
          {SAMPLE_PROJECTS.map((proj) => {
            const isSelected = proj.id === activeProject.id;
            return (
              <button
                key={proj.id}
                type="button"
                className={`sample-card ${isSelected ? 'selected' : ''}`}
                onClick={() => {
                  onSelectProject({
                    ...proj,
                    nodes: proj.nodes.map((n) => ({ ...n, askedQuestions: [] }))
                  });
                  onClose();
                }}
              >
                <div className="sample-domain">{proj.domain}</div>
                <div className="sample-title">{proj.title}</div>
                <p className="sample-desc">{proj.rawText}</p>
                <div className="sample-meta">{proj.nodes.length} Concept Nodes Ready</div>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleCustomIngest} className="custom-ingest-form">
          <div className="form-header-row">
            <div className="form-section-title">
              <Upload size={15} />
              <span>Upload Source File or Paste Project Code / README</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ts,.tsx,.js,.jsx,.py,.java,.cpp,.c,.go,.rs,.md,.txt,.json"
              className="hidden-file-input"
              onChange={handleFileUpload}
            />
            <button
              type="button"
              className="btn-upload-file"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileCode size={14} />
              <span>{uploadedFileName ? `Loaded: ${uploadedFileName}` : 'Upload Code File'}</span>
            </button>
          </div>
          <input
            type="text"
            className="text-input"
            placeholder="Project Title (e.g., Smart Attendance Face Recognition)"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
          />
          <textarea
            className="textarea-input"
            rows={4}
            placeholder="Paste core functions, architecture notes, or README sections here..."
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
          />
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={loading || !customText.trim()}>
              <Sparkles size={15} />
              <span>{loading ? 'Building Concept Graph...' : 'Build Concept Graph & Start'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
