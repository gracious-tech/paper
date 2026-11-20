
// Collection pictures whose top is busy or holds what matters (usually a face), so that the
// text of a full front cover reads far better at the bottom: 'both' moves the title and subtitle
// (a picture story's reference) down, 'subtitle' only the subtitle, where the title already
// reads well. A title never goes down without its subtitle. Keyed by `{collection}/{image id}`,
// as a cover's picture URL names it (see picture_key in cover.ts), and chosen by eye from
// renders of every Wild Bible picture story's and illustrated book's cover. Pictures not listed
// keep their text at the top
export const PICTURE_TEXT_AT_BOTTOM:Record<string, 'both'|'subtitle'> = {
    'wildbible/luk_10:33': 'both',  // The Parable of the Good Samaritan
    'wildbible/luk_15:21': 'both',  // The Parable of the Prodigal Son
    'wildbible/luk_2:16': 'both',  // The Birth of Jesus
    'wildbible/mrk_1:10': 'both',  // The Mission of John the Baptist, illustrated Mark
    'wildbible/mrk_1:23': 'both',  // Jesus Expels an Unclean Spirit
    'wildbible/mrk_2:19': 'both',  // Questions about Fasting
    'wildbible/mrk_2:27': 'both',  // The Lord of the Sabbath
    'wildbible/mrk_3:31': 'both',  // Jesus' Mother and Brothers
    'wildbible/mrk_5:29': 'both',  // The Healing Touch of Jesus
    'wildbible/mrk_7:30': 'both',  // The Faith of the Gentile Woman
    'wildbible/mrk_8:14': 'both',  // The Leaven of the Pharisees and of Herod
    'wildbible/mrk_8:29': 'both',  // Peter's Confession of Christ
    'wildbible/mrk_9:27': 'both',  // The Boy with an Evil Spirit
    'wildbible/mrk_9:36': 'both',  // The Greatest in the Kingdom
    'wildbible/mrk_10:16': 'both',  // Jesus Blesses the Children
    'wildbible/mrk_10:39': 'both',  // The Request of James and John
    'wildbible/mrk_11:9': 'both',  // The Triumphal Entry
    'wildbible/mrk_11:15': 'both',  // Jesus Cleanses the Temple
    'wildbible/mrk_11:27': 'both',  // Jesus' Authority Challenged
    'wildbible/mrk_14:43': 'both',  // The Betrayal of Jesus
    'wildbible/mrk_14:60': 'both',  // Jesus before the Sanhedrin
    'wildbible/mrk_15:4': 'both',  // Jesus Delivered to Pilate
    'wildbible/mrk_15:12': 'both',  // Pilate Delivers Up Jesus
    'wildbible/mrk_15:19': 'both',  // The Soldiers Mock Jesus
    'wildbible/mrk_12:30': 'subtitle',  // The Greatest Commandment
    'wildbible/mrk_13:28': 'subtitle',  // The Lesson of the Fig Tree
    'wildbible/mrk_14:2': 'subtitle',  // The Plot to Kill Jesus
    'wildbible/mrk_14:10': 'subtitle',  // Judas Agrees to Betray Jesus
    'wildbible/mrk_8:38': 'subtitle',  // The Ascension
}
