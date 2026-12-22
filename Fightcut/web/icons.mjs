const paths={
 film:'M3 4h18v16H3z M3 8h18 M8 4v4 M16 4v4 M10 11l5 3-5 3z',
 grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 bookmark:'M5 5q0-2 2-2h10q2 0 2 2v16l-7-4.5L5 21z',
 keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2z M6 9h.1 M10 9h.1 M14 9h.1 M18 9h.1 M6 12h.1 M10 12h.1 M14 12h.1 M18 12h.1 M8 15h8',
 upload:'M12 15V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
 play:'M6 3.8q0-1.3 1.2-.6l13.1 8q1.3.8 0 1.6l-13.1 8q-1.2.7-1.2-.6z',
 pause:'M5 4h5v16H5zM14 4h5v16h-5z',
 previous:'M4 5h2v14H4zM20 4l-12 8 12 8z',next:'M18 5h2v14h-2zM4 4l12 8-12 8z',
 volume:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q6 7 0 14',
 muted:'M3 9h4l5-4v14l-5-4H3zM16 9l6 6M16 15l6-6',
 full:'M4 9V4h5M15 4h5v5M4 15v5h5M15 20h5v-5',
 cut:'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 8l12 12M8 16 20 4',
 edit:'M4 16v4h4L21 7l-4-4zM14 6l4 4',
 undo:'M4 11l5-5M4 11l5 5M4 11h10q6 0 6 7',
 filter:'M3 7h4m4 0h10M7 5h4v4H7zM3 17h10m4 0h4M13 15h4v4h-4z',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1.2-2 2.8M12 17h.01',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7h.01',
 x:'M6 6l12 12M6 18 18 6',check:'M4 12l5 5L20 6',
 wave:'M2 12h4l3-9 5 18 3-9h5', doc:'M5 2h10l5 5v15H5zM14 2v6h6M9 12h7M9 16h7',
 time:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 3',
 trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7'
}
export function icon(name){
 const solid=['play','pause','previous','next'].includes(name)
 return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="'+(solid?'currentColor':'none')+'" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="'+(solid?'.75':'1.8')+'"><path d="'+paths[name]+'"/></svg>'
}
