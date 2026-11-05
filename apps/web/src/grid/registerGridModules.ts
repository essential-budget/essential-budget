import {
  ModuleRegistry,
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  CellStyleModule,
  RowDragModule,
  RowSelectionModule,
  ColumnApiModule,
  ColumnAutoSizeModule,
  RowApiModule,
  RowStyleModule,
  RenderApiModule,
  ValidationModule,
} from "ag-grid-community";
// Loaded with the budget grid chunk, before its first render.
ModuleRegistry.registerModules([
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  CellStyleModule,
  RowDragModule,
  RowSelectionModule,
  ColumnApiModule,
  ColumnAutoSizeModule,
  RowApiModule,
  RowStyleModule,
  RenderApiModule,
  ...(import.meta.env.DEV ? [ValidationModule] : []),
]);
