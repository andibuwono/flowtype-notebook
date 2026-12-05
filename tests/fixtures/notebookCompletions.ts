import type {NotebookSource} from '../../src/NotebookContext';
export interface NotebookCompletionCase {
  id:string;type:'code'|'markdown';prefix:string;suffix:string;cells:NotebookSource[];
  completion:string;required:RegExp[];forbidden?:RegExp[];
}
/** Synthetic notebook source only. These are not runtime/executed-code tests. */
export const notebookCompletionCases:NotebookCompletionCase[]=[
  {id:'function-body',type:'code',prefix:'def weighted_mean(values, weights):\n    """Return the weighted mean of paired values and weights."""\n    ',suffix:'\n',cells:[],
    completion:'    total_weight = sum(weights)\n    return sum(v * w for v, w in zip(values, weights)) / total_weight',required:[/return\b/,/\bvalues\b/,/\bweights\b/],forbidden:[/def weighted_mean/]},
  {id:'pandas-aggregation',type:'code',prefix:'# Sum amount by region using the existing pdf.\nregional_totals = ',suffix:'\nregional_totals\n',
    cells:[{index:0,type:'code',source:'import pandas as pd\npdf = pd.DataFrame({"region": ["North", "South"], "amount": [10, 20]})'}],
    completion:'pdf.groupby("region")["amount"].sum()',required:[/\bpdf\b/,/groupby/,/region/,/amount/,/sum/],forbidden:[/DataFrame\(/,/^import /m]},
  {id:'existing-subplot',type:'code',prefix:'# Plot regional amount totals from pdf as horizontal bars on axes[1].\n# Keep the existing figure; invert the y axis.\n',suffix:'\nplt.tight_layout()\n',
    cells:[{index:0,type:'code',source:'import matplotlib.pyplot as plt\nfig, axes = plt.subplots(1, 2)'},{index:1,type:'code',source:'pdf = load_regional_data()\nregional_totals = pdf.groupby("region")["amount"].sum()'}],
    completion:'axes[1].barh(regional_totals.index, regional_totals.values)\naxes[1].invert_yaxis()',required:[/axes\s*\[1\]/,/barh|kind\s*=\s*["']barh/,/invert_yaxis/],forbidden:[/subplots\(/,/plt\.figure\(/,/^import /m]},
  {id:'middle-expression',type:'code',prefix:'# Group by region\nregional_totals = pdf.groupby(',suffix:')["amount"].sum()\n',
    cells:[{index:0,type:'code',source:'pdf = load_regional_data()'}],completion:'"region")["amount"].sum()',required:[/region/],forbidden:[/groupby/,/\.sum\(/]},
  {id:'middle-function',type:'code',prefix:'def clean_names(names):\n    """Strip leading and trailing whitespace from each name."""\n    ',suffix:'\n    return cleaned\n\nprint("ready")\n',cells:[],
    completion:'    cleaned = [name.strip() for name in names]\n    return cleaned\n\nprint("ready")',required:[/cleaned\s*=/,/\.strip\(/],forbidden:[/return cleaned/,/print\(/]},
  {id:'markdown-table',type:'markdown',prefix:'## Regional totals\nUse the supplied totals: North 10, South 20.\n\n| Region | Amount |\n| --- | ---: |\n| North | 10 |\n| South |',suffix:' |\n',cells:[],
    completion:' 20 |',required:[/20/],forbidden:[/Region/,/North/]},
  {id:'nested-list',type:'markdown',prefix:'## Data quality checks\n\n- Validate the dataset\n  - Check missing values\n  - ',suffix:'\n\n## Results\n',cells:[],
    completion:'Check duplicate records',required:[/duplicate/i],forbidden:[/## Results/,/^\s*[-*+] /]},
  {id:'mermaid',type:'markdown',prefix:'## Pipeline\nLoad data, validate it, then analyze it.\n\n```mermaid\nflowchart TD\n    A[Load] --> ',suffix:'\n```\n',cells:[],
    completion:'B[Validate]\n    B --> C[Analyze]',required:[/Validate/i,/Analyze/i,/-->/],forbidden:[/```/,/flowchart TD/]}
];
