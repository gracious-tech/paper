
// Change of a figure on the previous period, for stat tiles


// A delta as a tile shows it
export interface Delta {
    text:string
    direction:'up'|'down'|'flat'
    tone:'good'|'bad'|'flat'  // direction × whether up is good
}


export function make_delta(current:number, previous:number|null, period:string,
        up_is_good = true):Delta|null{
    // The signed change vs the previous period, or null when there is none to compare with
    if (previous === null){
        return null
    }
    if (current === previous){
        return {text: `no change vs ${period}`, direction: 'flat', tone: 'flat'}
    }
    const direction = current > previous ? 'up' : 'down'
    const tone = (direction === 'up') === up_is_good ? 'good' : 'bad'
    const change = previous === 0 ? `+${current}`
        : `${current > previous ? '+' : '−'}${Math.round(Math.abs(current - previous) / previous
            * 100)}%`
    return {text: `${change} vs ${period}`, direction, tone}
}
