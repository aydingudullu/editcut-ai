// On-demand loaders for heavy engines that are only needed after a user action
// (transcription, translation, match/story analysis, dubbing). Keeping them behind
// dynamic import() keeps them out of the initial JS bundle; the browser fetches
// each chunk the first time it is used and reuses it afterwards.

export const loadLocalModelEngine = () => import('./localModelEngine');
export const loadMatchHighlightAnalyzer = () => import('./matchHighlightAnalyzer');
export const loadStoryEditAnalyzer = () => import('./storyEditAnalyzer');
export const loadTranscriptDubbingEngine = () => import('./transcriptDubbingEngine');
