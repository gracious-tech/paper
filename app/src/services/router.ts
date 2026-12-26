
// The app's routes. A single `design` route serves both /designs/:id (editor or latest
// version) and /designs/:id/:version (a specific version selected) via an optional param —
// ViewDesign.vue tells the two cases apart by checking whether route.params.version is set

import {createRouter, createWebHistory} from 'vue-router'

import ViewDesigns from '@/comp/views/ViewDesigns.vue'
import ViewDesign from '@/comp/views/ViewDesign.vue'
import ViewDesignInvite from '@/comp/views/ViewDesignInvite.vue'
import ViewVersionShortlink from '@/comp/views/ViewVersionShortlink.vue'
import ViewAbout from '@/comp/views/ViewAbout.vue'
import ViewPrivacy from '@/comp/views/ViewPrivacy.vue'
import ViewPublishers from '@/comp/views/ViewPublishers.vue'
import ViewFromOne from '@/comp/views/ViewFromOne.vue'


export const router = createRouter({
    history: createWebHistory(),
    routes: [
        {path: '/', redirect: {name: 'designs'}},
        {path: '/designs', name: 'designs', component: ViewDesigns},
        {path: '/designs/:id/invite/:token', name: 'design-invite', component: ViewDesignInvite},
        {path: '/designs/:id/:version?', name: 'design', component: ViewDesign},
        // Short version-only link (printed on covers/QR codes — see versions.ts share_url)
        {path: '/v/:id', name: 'version-shortlink', component: ViewVersionShortlink},
        {path: '/about', name: 'about', component: ViewAbout},
        {path: '/privacy', name: 'privacy', component: ViewPrivacy},
        // The owners' replies to our requests to include their translations, for sharing
        {path: '/publishers', name: 'publishers', component: ViewPublishers},
        // A sheet too long for one page, sent from paper.bible/one in the hash (see from_one.ts)
        {path: '/from-one', name: 'from-one', component: ViewFromOne},
        {path: '/:pathMatch(.*)*', redirect: {name: 'designs'}},
    ],
})
