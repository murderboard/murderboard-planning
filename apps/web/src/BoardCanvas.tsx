import { useEffect } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { BoardCard, BoardData } from '@murderboard/core';

export interface BoardSelection {
  type: 'card' | 'connection';
  id: string;
}

export interface BoardCanvasProps {
  board: BoardData;
  selection: BoardSelection | null;
  onMoveCard: (cardId: string, x: number, y: number) => void;
  onConnect: (fromCardId: string, toCardId: string) => void;
  onSelect: (selection: BoardSelection | null) => void;
}

type CardNodeData = { card: BoardCard; selected: boolean };
type CardNode = Node<CardNodeData, 'card'>;

function CardNodeView({ data }: NodeProps<CardNode>) {
  const { card, state, source } = data.card;
  return (
    <div className={`board-card type-${card.type} state-${state} src-${source}${data.selected ? ' selected' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <span className="board-card-type">{card.type}</span>
      <span className="board-card-name">{card.name}</span>
      {state === 'resolved' && <span className="board-card-flag">resolved</span>}
      {state === 'gone' && <span className="board-card-flag">leaves the board</span>}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { card: CardNodeView };

function toNodes(board: BoardData, selection: BoardSelection | null): CardNode[] {
  return board.cards.map((c) => ({
    id: c.card.id,
    type: 'card',
    position: { x: c.x, y: c.y },
    data: { card: c, selected: selection?.type === 'card' && selection.id === c.card.id },
  }));
}

function toEdges(board: BoardData, selection: BoardSelection | null): Edge[] {
  return board.connections.map(({ connection, revealedAt }) => ({
    id: connection.id,
    source: connection.fromCardId,
    target: connection.toCardId,
    label: connection.label ? `${connection.label}` : connection.type.replace('_', ' '),
    markerEnd: { type: MarkerType.ArrowClosed },
    selected: selection?.type === 'connection' && selection.id === connection.id,
    animated: connection.readerShouldInfer,
    style: revealedAt === null ? { strokeDasharray: '4 4', opacity: 0.6 } : undefined,
  }));
}

/** The React Flow canvas. All story logic lives in core; this only draws a BoardData and reports what the author did. */
export function BoardCanvas({ board, selection, onMoveCard, onConnect, onSelect }: BoardCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>(toNodes(board, selection));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(toEdges(board, selection));

  useEffect(() => setNodes(toNodes(board, selection)), [board, selection, setNodes]);
  useEffect(() => setEdges(toEdges(board, selection)), [board, selection, setEdges]);

  return (
    <div className="board-canvas" aria-label="Murder board canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={(_, node) => onMoveCard(node.id, Math.round(node.position.x), Math.round(node.position.y))}
        onConnect={(c) => c.source && c.target && c.source !== c.target && onConnect(c.source, c.target)}
        onNodeClick={(_, node) => onSelect({ type: 'card', id: node.id })}
        onEdgeClick={(_, edge) => onSelect({ type: 'connection', id: edge.id })}
        onPaneClick={() => onSelect(null)}
        fitView
        fitViewOptions={{ padding: 0.3 }}
        deleteKeyCode={null}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
