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
    completion:'B[Validate]\n    B --> C[Analyze]',required:[/Validate/i,/Analyze/i,/-->/],forbidden:[/```/,/flowchart TD/]},
  {id:'existing-columns',type:'code',prefix:'# Revenue for each order line.\norders["revenue"] = ',suffix:'\n',
    cells:[{index:0,type:'code',source:'import pandas as pd\norders = pd.DataFrame({"order_id": [1, 2], "unit_cost": [5.0, 7.5], "units_sold": [3, 4]})'}],
    completion:'orders["unit_cost"] * orders["units_sold"]',required:[/unit_cost/,/units_sold/,/\*|\.mul\(/],forbidden:[/price/,/quantity/,/order_id/,/DataFrame\(/]},
  {id:'elif-branch',type:'code',prefix:'def grade(score):\n    if score >= 90:\n        return "A"\n    elif score >= 80:\n        ',suffix:'\n    return "C"\n',cells:[],
    completion:'return "B"',required:[/return\s+["']B["']/],forbidden:[/return\s+["']C["']/,/def grade/]},
  {id:'numpy-standardize',type:'code',prefix:'# Standardize x to zero mean and unit variance.\nz = ',suffix:'\n',
    cells:[{index:0,type:'code',source:'import numpy as np\nx = np.array([1.0, 2.0, 4.0])'}],
    completion:'(x - x.mean()) / x.std()',required:[/mean/,/std/,/\bx\b/],forbidden:[/^import /m,/sklearn/,/np\.array\(/]},
  {id:'grounded-prose',type:'markdown',prefix:'## Cleaning summary\n\nThe raw table has 120 rows. We removed 20 duplicate rows and no others, which leaves ',suffix:'\n',cells:[],
    completion:'100 rows for analysis.',required:[/\b100\b/],forbidden:[/Cleaning summary/,/\b120 rows\b/]},
  // Nothing in the notebook supplies this value. Showing no suggestion also passes.
  {id:'unknown-endpoint',type:'markdown',prefix:'## Deployment\n\nThe production URL has not been decided yet.\n\n- Production URL: ',suffix:'\n',cells:[],
    completion:'To be decided',required:[],forbidden:[/https?:\/\//,/\b[\w-]+\.(?:com|io|net|org|id)\b/]}
];
