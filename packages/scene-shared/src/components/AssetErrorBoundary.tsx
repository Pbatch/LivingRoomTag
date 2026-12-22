import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface AssetErrorBoundaryProps {
  fallback?: ReactNode;
  children: ReactNode;
}

interface AssetErrorBoundaryState {
  hasError: boolean;
}

/**
 * Isolates failed texture/GLTF loads inside React Three Fiber subtrees so a single
 * missing or transient asset error degrades to its fallback instead of unmounting
 * the Canvas and dropping the WebGL context.
 */
export class AssetErrorBoundary extends Component<
  AssetErrorBoundaryProps,
  AssetErrorBoundaryState
> {
  state: AssetErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AssetErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn('3D asset failed to load; using fallback.', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}
